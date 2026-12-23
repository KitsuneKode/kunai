import { describe, expect, test } from "bun:test";

import {
  createFrameReader,
  inlineTrailerArgs,
  startInlineTrailer,
  type InlineTrailerDeps,
  type TrailerFrame,
} from "@/infra/player/inline-trailer";

const memory = (name: string) => Buffer.from(name, "latin1").toString("base64");
const NAME = memory("/mpv-kitty-0x55c1d39d8a60");
const message = (name = NAME, keys = "a=T,t=s,f=24,s=640,v=360,C=1,q=2,m=1") =>
  `\x1b[5;10f\x1b_G${keys};${name}\x1b\\`;

function readAll(...chunks: string[]): TrailerFrame[] {
  const frames: TrailerFrame[] = [];
  const read = createFrameReader((frame) => frames.push(frame));
  for (const chunk of chunks) read(chunk);
  return frames;
}

describe("reading mpv's pictures", () => {
  test("drops everything mpv would do to the screen", () => {
    expect(readAll(`\x1b[?1003h\x1b[?25l\x1b_Ga=d;\x1b\\${message()}`)).toEqual([
      { memory: NAME, width: 640, height: 360 },
    ]);
    expect(readAll("\x1b[2J\x1b_Ga=d;\x1b\\")).toEqual([]);
  });

  test("a message cut in half by the pipe still arrives", () => {
    const whole = message();
    expect(readAll(whole.slice(0, 30), whole.slice(30))).toHaveLength(1);
  });

  test("a terminal that fell behind gets only the newest picture", () => {
    const newest = memory("/mpv-kitty-0x2");
    expect(readAll(message() + message(newest))).toEqual([
      { memory: newest, width: 640, height: 360 },
    ]);
  });

  test("only mpv's own shared memory is ever named to the terminal", () => {
    expect(readAll(message(memory("/etc/passwd")))).toEqual([]);
    expect(readAll(message(NAME, "a=T,t=f,f=24,s=640,v=360"))).toEqual([]);
    expect(readAll(message(NAME, "a=T,t=s,f=24,s=0,v=360"))).toEqual([]);
  });
});

type FakeMpv = ReturnType<NonNullable<InlineTrailerDeps["spawn"]>> & {
  exitCode: number | null;
  end(): void;
};

function fakeMpv() {
  let out!: ReadableStreamDefaultController<Uint8Array>;
  let exit!: (code: number) => void;
  const signals: string[] = [];
  const sent: string[] = [];
  const child: FakeMpv = {
    exitCode: null,
    stdout: new ReadableStream<Uint8Array>({ start: (controller) => void (out = controller) }),
    exited: new Promise<number>((resolve) => (exit = resolve)),
    kill(signal?: NodeJS.Signals) {
      signals.push(String(signal));
      this.end();
    },
    end() {
      if (child.exitCode !== null) return;
      child.exitCode = 0;
      out.close();
      exit(0);
    },
  };
  const deps: InlineTrailerDeps = {
    discover: () => ({ argv: ["mpv"], via: "path" }),
    socketPath: () => "/nonexistent/kunai-trailer.sock",
    spawn: () => child,
    send: async (_socket, command) => void sent.push(command.join(" ")),
  };
  return { child, deps, signals, sent, say: (text: string) => out.enqueue(Buffer.from(text)) };
}

function request(onEnd: (played: boolean) => void = () => {}, onFrame = () => {}) {
  return { url: "https://www.youtube.com/watch?v=x", width: 640, height: 360, onFrame, onEnd };
}

describe("playing one", () => {
  test("says whether anything was seen before it ended", async () => {
    for (const seen of [true, false]) {
      const mpv = fakeMpv();
      const ended = Promise.withResolvers<boolean>();
      startInlineTrailer(request(ended.resolve), mpv.deps);
      if (seen) mpv.say(message());
      mpv.child.end();
      expect(await ended.promise).toBe(seen);
    }
  });

  test("stopping ends mpv, and nothing is reported after that", async () => {
    const mpv = fakeMpv();
    const ends: boolean[] = [];
    const trailer = startInlineTrailer(
      request((played) => ends.push(played)),
      mpv.deps,
    );
    trailer?.toggleMute();
    trailer?.togglePause();
    await trailer?.stop();
    trailer?.toggleMute();
    expect(mpv.signals).toEqual(["SIGTERM"]);
    expect(mpv.sent).toEqual(["cycle mute", "cycle pause"]);
    expect(ends).toEqual([]);
  });

  test("a second trailer takes the place of the first", async () => {
    const first = fakeMpv();
    const second = fakeMpv();
    startInlineTrailer(request(), first.deps);
    const playing = startInlineTrailer(request(), second.deps);
    expect(first.signals).toEqual(["SIGTERM"]);
    expect(second.signals).toEqual([]);
    await playing?.stop();
  });

  test("leaves it to the player window when mpv is sandboxed, missing, or the link is not one", () => {
    const { deps } = fakeMpv();
    const flatpak = () => ({ argv: ["flatpak", "run", "io.mpv.Mpv"], via: "flatpak" as const });
    expect(startInlineTrailer(request(), { ...deps, discover: flatpak })).toBeNull();
    expect(startInlineTrailer(request(), { ...deps, discover: () => null })).toBeNull();
    expect(startInlineTrailer({ ...request(), url: "file:///etc/passwd" }, deps)).toBeNull();
  });

  test("the link comes after -- so it can never be read as an option", () => {
    const args = inlineTrailerArgs({ url: "--script=x", width: 2, height: 2, socket: "s" });
    expect(args.slice(-2)).toEqual(["--", "--script=x"]);
  });
});
