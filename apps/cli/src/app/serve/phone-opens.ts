/**
 * What a phone can open. A phone's own player starts faster, jumps better and
 * works with AirPlay and the lock screen, so a stream it can fetch by itself is
 * worth looking for.
 */

import type { StreamInfo } from "@/domain/types";
import { readBoundedBody } from "@/services/network/bounded-body";

export type BrowserMedia = "hls" | "file";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
/** The start of a playlist names its first pieces, and that is all this looks at. */
const START_BYTES = 64 * 1_024;
/** A site that sends the whole playlist anyway may send this much. */
const PLAYLIST_BYTES = 4 * 1_024 * 1_024;
/** Enough video to tell how fast its server is. A quick one sends this in a blink. */
const TASTE_BYTES = 512 * 1_024;
/** A server that needs longer than this for a taste is a slow one. */
const TASTE_LIMIT_MS = 4_000;
/** Video must come this much quicker than it plays, or it stops again and again. */
const HEADROOM = 1.25;
/** Nothing shows before the first piece is there, and some are 20 seconds of video. */
const FIRST_PIECE_MS = 6_000;
/** What a taste of a file, which does not say how long it plays, may take. */
const FILE_TASTE_MS = 1_500;
/** A list of qualities, the list of pieces in one of them, then a piece. */
const MAX_STEPS = 4;

/** What the first bytes and the type say, for the two things a phone browser plays by itself. */
export function browserMedia(contentType: string, head: Uint8Array): BrowserMedia | null {
  const text = new TextDecoder("latin1").decode(head);
  if (
    /mpegurl/i.test(contentType) ||
    text
      .replace(/^\u00ef\u00bb\u00bf/, "")
      .trimStart()
      .startsWith("#EXTM3U")
  )
    return "hls";
  // ISO media (MP4) names itself in its fifth to eighth byte. Matroska, DASH and FLV do not play.
  return text.slice(4, 8) === "ftyp" ? "file" : null;
}

type Get = (url: string, init: RequestInit) => Promise<Response>;

/** A stream the phone opens by itself, and whether its server keeps up with the picture. */
export type OpensAlone = {
  readonly kind: BrowserMedia;
  readonly quick: boolean;
  readonly heights?: readonly number[];
};

/**
 * Many servers open at once and then send less than the film needs, which plays as a
 * picture that keeps stopping. Null when the address does not open.
 */
async function taste(
  ask: (address: string, bytes: number) => Promise<Response>,
  address: string,
  signal: AbortSignal,
  { seconds, now }: { readonly seconds?: number; readonly now: () => number },
): Promise<boolean | null> {
  const begun = now();
  const answer = await ask(address, TASTE_BYTES);
  if (!answer.ok || !answer.body) return null;
  let got = 0;
  const reader = answer.body.getReader();
  try {
    while (got < TASTE_BYTES) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  const took = now() - begun;
  if (!seconds) return took * HEADROOM <= FILE_TASTE_MS;
  const whole = Number(
    answer.headers.get("content-range")?.split("/")[1] ??
      answer.headers.get("content-length") ??
      got,
  );
  const part = Math.min(1, got / (whole || got));
  return took * HEADROOM <= seconds * 1_000 * part && took <= FIRST_PIECE_MS * part;
}

/**
 * Whether the stream opens without the headers Kunai sends for its source, from the
 * playlist down to a piece of video. Many sources send headers their files never ask
 * for, so what they send says little and only trying tells.
 */
export async function opensAlone(
  { url }: Pick<StreamInfo, "url">,
  signal: AbortSignal,
  get: Get = (address, init) => fetch(address, init),
  { now = () => performance.now(), limitMs = TASTE_LIMIT_MS } = {},
): Promise<OpensAlone | null> {
  let address = url;
  let seconds: number | undefined;
  let heights: number[] = [];
  const ask = (at: string, bytes: number) =>
    get(at, { headers: { "user-agent": IPHONE, range: `bytes=0-${bytes - 1}` }, signal });
  const tasted = async (kind: BrowserMedia): Promise<OpensAlone | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Promise<false>((done) => {
      timer = setTimeout(() => done(false), limitMs);
    });
    const quick = await Promise.race([
      taste(ask, address, signal, { seconds, now }),
      tooLong,
    ]).finally(() => clearTimeout(timer));
    return quick === null ? null : { kind, quick, ...(heights.length > 1 ? { heights } : {}) };
  };
  for (let step = 0; step < MAX_STEPS; step += 1) {
    // A page may not open plain http, and says nothing when it is asked to.
    if (!address.startsWith("https://")) return null;
    if (step > 0 && seconds !== undefined && !/m3u8/i.test(address)) return tasted("hls");
    const answer = await ask(address, START_BYTES);
    if (!answer.ok || !answer.body) return null;
    const type = answer.headers.get("content-type") ?? "";
    if (step > 0 && !/m3u8|mpegurl/i.test(address + type)) {
      void answer.body.cancel().catch(() => {});
      return tasted("hls");
    }
    const bytes = await readBoundedBody(answer.body, PLAYLIST_BYTES, signal);
    const kind = bytes && browserMedia(type, bytes);
    if (!bytes || !kind) return null;
    // An iPhone jumps around in a file, and refuses one that only comes whole.
    if (kind === "file") return answer.status === 206 ? tasted("file") : null;
    const text = new TextDecoder().decode(bytes);
    if (step === 0 && text.includes("#EXT-X-STREAM-INF:")) {
      // A bandwidth or an arbitrary variant name is not a pixel height.
      const sizes = new Set<number>();
      for (const line of text.split(/\r?\n/)) {
        if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;
        const height = Number(
          /(?:^|[:,])RESOLUTION=\d{1,5}x(\d{1,5})(?:,|$)/i.exec(line.trim())?.[1],
        );
        if (height > 0 && height <= 8640) sizes.add(height);
      }
      heights = [...sizes].sort((a, b) => b - a);
    }
    const next = text.split(/\r?\n/).find((line) => line.trim() && !line.startsWith("#"));
    if (!next) return null;
    seconds = Number(/#EXTINF:([\d.]+)/.exec(text)?.[1]) || undefined;
    address = new URL(next.trim(), answer.url || address).href;
  }
  return null;
}
