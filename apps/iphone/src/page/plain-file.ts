/**
 * Plays an MP4 or Matroska file whose site only answers Kunai.
 *
 * A `<video>` can only open an address, and this file has none a page may use.
 * So the file is read bit by bit through `fetch` and handed to the video as
 * pieces. Nothing is decoded or changed on the way: the same pictures and
 * sound get a new wrapping.
 */
import type { PhoneAudio, PhoneTracks } from "@/app/serve/phone-types";
import {
  CustomSource,
  EncodedAudioPacketSource,
  type EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
  MATROSKA,
  MP4,
  Mp4OutputFormat,
  NullTarget,
  Output,
  WEBM,
} from "mediabunny";

/** Seconds kept ready, and kept behind for a short step back. A phone has little memory. */
const AHEAD = 30;
const BEHIND = 15;
const PIECE_SECONDS = 2;
/** Such sites are slow on one connection and quick on several. */
const BLOCK = 512_000;
const BLOCKS_AT_ONCE = 6;
const MEMORY = 12_000_000;

const Media = () => globalThis.ManagedMediaSource ?? globalThis.MediaSource;

function reader(address: string, signal: AbortSignal): CustomSource {
  const get = async (from: number, to: number) => {
    const answer = await fetch(address, { headers: { range: `bytes=${from}-${to - 1}` }, signal });
    if (answer.status !== 206) throw new Error(`the file answered ${answer.status}`);
    return answer;
  };
  return new CustomSource({
    maxCacheSize: MEMORY,
    prefetchProfile: "network",
    handleUnhandledError: () => {},
    async getSize() {
      const size = Number((await get(0, 1)).headers.get("content-range")?.split("/")[1]);
      if (!Number.isFinite(size)) throw new Error("the file did not say how long it is");
      return size;
    },
    read(start, end) {
      const coming: Promise<Uint8Array<ArrayBuffer>>[] = [];
      let at = start;
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          while (at < end && coming.length < BLOCKS_AT_ONCE) {
            const to = Math.min(end, at + BLOCK);
            const block = get(at, to).then(
              async (answer) => new Uint8Array(await answer.arrayBuffer()),
            );
            // One that fails is reported when its turn comes.
            block.catch(() => {});
            coming.push(block);
            at = to;
          }
          const next = await coming.shift();
          if (next) controller.enqueue(next);
          if (at >= end && coming.length === 0) controller.close();
        },
      });
    },
  });
}

const happened = (target: EventTarget, ...names: readonly string[]) =>
  new Promise<void>((done) => {
    const heard = new AbortController();
    for (const name of names)
      target.addEventListener(
        name,
        () => {
          heard.abort();
          done();
        },
        { signal: heard.signal },
      );
  });

/** The video's memory: pieces go in one after another, and old ones come out. */
class Shelf {
  constructor(
    private readonly video: HTMLVideoElement,
    private readonly buffer: SourceBuffer,
  ) {}

  private async settle(): Promise<void> {
    while (this.buffer.updating) await happened(this.buffer, "updateend");
  }

  /** Seconds ready after `at`, or 0 when it stands in a gap. */
  readyAfter(at: number): number {
    const { buffered } = this.buffer;
    for (let index = 0; index < buffered.length; index += 1)
      if (buffered.start(index) <= at + 0.3 && buffered.end(index) > at)
        return buffered.end(index) - at;
    return 0;
  }

  async add(piece: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.settle();
    const old = this.video.currentTime - BEHIND;
    if (this.buffer.buffered.length > 0 && this.buffer.buffered.start(0) < old - PIECE_SECONDS) {
      this.buffer.remove(0, old);
      await this.settle();
    }
    this.buffer.appendBuffer(piece);
    await this.settle();
  }

  async clear(): Promise<void> {
    await this.settle();
    this.buffer.remove(0, Number.POSITIVE_INFINITY);
    await this.settle();
  }
}

type Tracks = { readonly picture: InputVideoTrack; readonly sound: InputAudioTrack | null };

/** Keep all decodable soundtracks in primary-first order. */
async function playable(input: Input, support: typeof MediaSource) {
  const picture = await input.getPrimaryVideoTrack();
  const video = await picture?.getCodecParameterString();
  if (!picture || !video) throw new Error("the file has no picture");
  const first = await input.getPrimaryAudioTrack();
  const others = (await input.getAudioTracks()).filter((track) => track !== first);
  const sounds = first ? [first, ...others] : others;
  const choices: { type: string; sound: InputAudioTrack; language: string; label: string }[] = [];
  for (const sound of sounds) {
    const type = `video/mp4; codecs="${video}, ${await sound.getCodecParameterString()}"`;
    if (support.isTypeSupported(type)) {
      choices.push({
        type,
        sound,
        language: await sound.getLanguageCode(),
        label: (await sound.getName()) ?? "",
      });
    }
  }
  const type = `video/mp4; codecs="${video}"`;
  if (choices.length === 0 && (sounds.length > 0 || !support.isTypeSupported(type)))
    throw new Error("this phone does not play what is in the file");
  return { type, picture, choices };
}

/** Wraps the file again from the picture at `from` on, piece by piece. */
async function wrap(
  { picture, sound }: Tracks,
  from: number,
  give: (piece: Uint8Array<ArrayBuffer>) => void,
  ready: () => Promise<boolean>,
): Promise<boolean> {
  let head: Uint8Array[] = [];
  const join = (data: Uint8Array) => {
    give(new Uint8Array(Buffer.concat([...head, data])));
    head = [];
  };
  const output = new Output({
    target: new NullTarget(),
    format: new Mp4OutputFormat({
      fastStart: "fragmented",
      minimumFragmentDuration: PIECE_SECONDS,
      onFtyp: (data) => head.push(data),
      onMoov: join,
      onMoof: (data) => head.push(data),
      onMdat: join,
    }),
  });
  const pictures = new EncodedPacketSink(picture);
  const { codec } = picture;
  const pictureConfig = await picture.getDecoderConfig();
  if (!codec || !pictureConfig) throw new Error("the picture cannot be read");
  const pictureTo = new EncodedVideoPacketSource(codec);
  output.addVideoTrack(pictureTo);
  const soundConfig = await sound?.getDecoderConfig();
  const soundTo = sound?.codec ? new EncodedAudioPacketSource(sound.codec) : null;
  if (soundTo) output.addAudioTrack(soundTo);
  await output.start();

  let nextPicture = (await pictures.getKeyPacket(from)) ?? (await pictures.getFirstKeyPacket());
  const sounds = sound && new EncodedPacketSink(sound);
  let nextSound: EncodedPacket | null = null;
  if (sounds && nextPicture)
    nextSound = (await sounds.getPacket(nextPicture.timestamp)) ?? (await sounds.getFirstPacket());
  while (nextPicture || nextSound) {
    if (!(await ready())) {
      await output.cancel();
      return false;
    }
    if (nextPicture && (!nextSound || nextPicture.timestamp <= nextSound.timestamp)) {
      await pictureTo.add(nextPicture, { decoderConfig: pictureConfig });
      nextPicture = await pictures.getNextPacket(nextPicture);
    } else if (nextSound && sounds && soundTo) {
      await soundTo.add(nextSound, { decoderConfig: soundConfig ?? undefined });
      nextSound = await sounds.getNextPacket(nextSound);
    }
  }
  await output.finalize();
  return true;
}

export async function playFile(
  video: HTMLVideoElement,
  address: string,
  start: number,
  onTrouble: () => void,
  signal: AbortSignal,
  register: (menu: PhoneTracks) => void,
  preference?: PhoneAudio,
): Promise<() => void> {
  signal.throwIfAborted();
  const Source = Media();
  if (!Source) throw new Error("this phone needs iOS 17.1 or newer");
  const over = new AbortController();
  const input = new Input({
    formats: [MP4, MATROSKA, WEBM],
    source: reader(address, over.signal),
  });
  let endTrack = () => {};
  const stop = () => {
    if (over.signal.aborted) return;
    signal.removeEventListener("abort", stop);
    over.abort();
    endTrack();
    input.dispose();
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    const { type, picture, choices } = await playable(input, Source);
    const length = await input.computeDuration([picture]);
    let current = 0;
    // Replacing video.src resets the element. A second choice during sourceopen
    // must inherit the original playhead, rate and intent, even for a switch back.
    let pending: { from: number; resume: boolean; rate: number } | undefined;
    // A remux contains a single audio stream. Open a fresh buffer at the
    // current playhead, retaining the file reader and its range cache.
    const attach = async (index: number, from: number) => {
      over.signal.throwIfAborted();
      endTrack();
      const run = new AbortController();
      const media = new Source();
      const link = URL.createObjectURL(media);
      endTrack = () => {
        run.abort();
        URL.revokeObjectURL(link);
      };
      const choice = choices[index];
      video.disableRemotePlayback = true;
      video.src = link;
      await Promise.race([happened(media, "sourceopen"), happened(run.signal, "abort")]);
      run.signal.throwIfAborted();
      media.duration = length;
      const shelf = new Shelf(video, media.addSourceBuffer(choice?.type ?? type));
      const tracks = { picture, sound: choice?.sound ?? null };
      void keepUp({ video, media, shelf, tracks, start: from, signal: run.signal }).catch(() => {
        if (!run.signal.aborted) onTrouble();
      });
      if (from > 0) video.currentTime = from;
      current = index;
    };
    const language = preference === "dub" ? /^(en|eng)(-|$)/i : /^(ja|jpn)(-|$)/i;
    const preferred = preference ? choices.findIndex((track) => language.test(track.language)) : 0;
    await attach(Math.max(0, preferred), start);
    register({
      tracks: choices,
      get selected() {
        return current;
      },
      async choose(index) {
        if (over.signal.aborted || !choices[index]) return false;
        if (!pending && index === current) return true;
        const choice = pending
          ? { ...pending }
          : { from: video.currentTime, resume: !video.paused, rate: video.playbackRate };
        pending = choice;
        try {
          await attach(index, choice.from);
          if (pending !== choice || over.signal.aborted) return false;
          video.playbackRate = choice.rate;
          if (choice.resume) await video.play().catch(() => {});
          return pending === choice && !over.signal.aborted;
        } catch {
          if (pending === choice && !over.signal.aborted) onTrouble();
          return false;
        } finally {
          if (pending === choice) pending = undefined;
        }
      },
    });
    return stop;
  } catch (error) {
    stop();
    throw error;
  }
}

async function keepUp({
  video,
  media,
  shelf,
  tracks,
  start,
  signal,
}: {
  readonly video: HTMLVideoElement;
  readonly media: MediaSource;
  readonly shelf: Shelf;
  readonly tracks: Tracks;
  readonly start: number;
  readonly signal: AbortSignal;
}): Promise<void> {
  const next: { from: number | null } = { from: start };
  let place = start;
  // A jump outside what is ready starts the wrapping again at the new place.
  video.addEventListener(
    "seeking",
    () => {
      const { currentTime } = video;
      const onItsWay = Math.abs(currentTime - place) < PIECE_SECONDS;
      if (!onItsWay && shelf.readyAfter(currentTime) === 0) next.from = currentTime;
    },
    { signal },
  );
  while (!signal.aborted) {
    if (next.from === null) {
      await Promise.race([happened(video, "seeking"), happened(signal, "abort")]);
      continue;
    }
    place = next.from;
    next.from = null;
    await shelf.clear();
    let adding = Promise.resolve();
    const finished = await wrap(
      tracks,
      place,
      (piece) => {
        adding = adding.then(() => shelf.add(piece));
      },
      async () => {
        await adding;
        while (!signal.aborted && next.from === null && shelf.readyAfter(video.currentTime) > AHEAD)
          await Promise.race([happened(video, "timeupdate", "seeking"), happened(signal, "abort")]);
        return !signal.aborted && next.from === null;
      },
    );
    await adding;
    if (finished && media.readyState === "open") media.endOfStream();
  }
}
