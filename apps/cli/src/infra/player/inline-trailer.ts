// A trailer drawn inside the terminal
//
// mpv decodes, plays the sound and keeps time. For each picture it prints one
// short line that names a piece of shared memory, so no video ever passes
// through Kunai: only the newest name is handed on, and the terminal reads the
// pixels itself. What mpv prints around it (clear the screen, hide the cursor)
// is dropped, because this screen is not mpv's.

import { existsSync } from "node:fs";
import { unlink } from "node:fs/promises";

import { discoverMpvInvocation } from "./mpv-discovery";
import { createMpvIpcEndpoint, newMpvIpcSessionId } from "./mpv-ipc-endpoint";
import { isAllowedMpvUrl } from "./mpv-playback-url";
import {
  registerMpvProcess,
  terminateMpvProcess,
  type MpvChildProcess,
} from "./mpv-process-registry";

export type TrailerFrame = {
  /** The shared memory name, already base64 as the terminal wants it. */
  readonly memory: string;
  readonly width: number;
  readonly height: number;
};

export type InlineTrailerRequest = {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly onFrame: (frame: TrailerFrame) => void;
  /** `played`: at least one picture arrived before it ended. */
  readonly onEnd: (played: boolean) => void;
};

export type InlineTrailer = {
  readonly toggleMute: () => void;
  readonly togglePause: () => void;
  readonly stop: () => Promise<void>;
};

// oxlint-disable-next-line eslint/no-control-regex -- terminal messages start with a literal ESC
const FRAME = /\x1b_G([^;\x1b]*);([A-Za-z0-9+/=]+)\x1b\\/g;
/** One message is about 100 bytes. Anything longer is not a frame. */
const LONGEST_MESSAGE = 4096;
const MEMORY_NAME = /^\/mpv-kitty-[\w-]+$/;

/** Reads mpv's output and keeps only the newest picture of each chunk. */
export function createFrameReader(onFrame: (frame: TrailerFrame) => void) {
  let rest = "";
  return (chunk: string): void => {
    const text = rest + chunk;
    let latest: TrailerFrame | null = null;
    let end = 0;
    for (const match of text.matchAll(FRAME)) {
      end = match.index + match[0].length;
      const [, keys = "", memory = ""] = match;
      const fields = new Map(
        keys.split(",").map((pair): [string, string] => {
          const at = pair.indexOf("=");
          return [pair.slice(0, at), pair.slice(at + 1)];
        }),
      );
      const width = Number(fields.get("s"));
      const height = Number(fields.get("v"));
      if (fields.get("t") !== "s" || fields.get("f") !== "24") continue;
      if (!(width > 0 && height > 0)) continue;
      if (!MEMORY_NAME.test(Buffer.from(memory, "base64").toString("latin1"))) continue;
      latest = { memory, width, height };
    }
    rest = text.slice(end).slice(-LONGEST_MESSAGE);
    if (latest) onFrame(latest);
  };
}

export function inlineTrailerArgs(input: {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly socket: string;
}): readonly string[] {
  return [
    // The person's own settings are for their player window: a forced output or
    // full screen there must not reach into this one.
    "--no-config",
    "--no-terminal",
    "--input-default-bindings=no",
    `--input-ipc-server=${input.socket}`,
    "--vo=kitty",
    "--vo-kitty-use-shm=yes",
    "--vo-kitty-alt-screen=no",
    "--vo-kitty-config-clear=no",
    // Only the pixel size matters. Where it goes on screen is decided here.
    "--vo-kitty-cols=80",
    "--vo-kitty-rows=24",
    `--vo-kitty-width=${input.width}`,
    `--vo-kitty-height=${input.height}`,
    "--profile=sw-fast",
    "--hwdec=no",
    "--volume=80",
    // A trailer is short and nobody seeks in it.
    "--demuxer-max-bytes=24MiB",
    "--demuxer-max-back-bytes=2MiB",
    "--ytdl-format=bv*[height<=480][fps<=30]+ba/b[height<=480]/b",
    "--",
    input.url,
  ];
}

export type InlineTrailerDeps = {
  readonly discover?: typeof discoverMpvInvocation;
  readonly socketPath?: () => string;
  readonly spawn?: (argv: readonly string[]) => MpvChildProcess & {
    readonly stdout: ReadableStream<Uint8Array>;
  };
  readonly send?: (socket: string, command: readonly string[]) => Promise<void>;
};

async function sendToMpv(socket: string, command: readonly string[]): Promise<void> {
  const connection = await Bun.connect({ unix: socket, socket: { data() {}, error() {} } });
  connection.write(`${JSON.stringify({ command })}\n`);
  connection.end();
}

/** mpv leaves the last picture behind when it is stopped between two frames. */
async function freeMemory(memory: string | null): Promise<void> {
  if (!memory || process.platform !== "linux") return;
  const path = `/dev/shm${Buffer.from(memory, "base64").toString("latin1")}`;
  if (existsSync(path)) await unlink(path).catch(() => undefined);
}

let live: InlineTrailer | null = null;

/** Null when it cannot be played here; the caller has the player window to fall back on. */
export function startInlineTrailer(
  request: InlineTrailerRequest,
  deps: InlineTrailerDeps = {},
): InlineTrailer | null {
  const mpv = (deps.discover ?? discoverMpvInvocation)();
  // A sandboxed mpv has its own shared memory, which the terminal cannot open.
  if (!mpv || mpv.via !== "path" || !isAllowedMpvUrl(request.url, "remote")) return null;
  void live?.stop();

  let socket: string;
  try {
    socket = (deps.socketPath ?? (() => createMpvIpcEndpoint(newMpvIpcSessionId()).path))();
  } catch {
    return null;
  }
  const argv = [
    ...mpv.argv,
    ...inlineTrailerArgs({
      url: request.url,
      width: request.width,
      height: request.height,
      socket,
    }),
  ];
  const spawn =
    deps.spawn ??
    ((command) => Bun.spawn([...command], { stdin: "ignore", stdout: "pipe", stderr: "ignore" }));
  const child = spawn(argv);
  const unregister = registerMpvProcess(child);
  let memory: string | null = null;
  let stopped = false;

  const read = createFrameReader((frame) => {
    memory = frame.memory;
    if (!stopped) request.onFrame(frame);
  });
  const tell = (command: readonly string[]) => {
    if (stopped) return;
    // Too early (mpv has not opened its socket yet) is the only way this fails.
    void (deps.send ?? sendToMpv)(socket, command).catch(() => undefined);
  };
  const trailer: InlineTrailer = {
    toggleMute: () => tell(["cycle", "mute"]),
    togglePause: () => tell(["cycle", "pause"]),
    async stop() {
      if (!stopped) {
        stopped = true;
        await terminateMpvProcess(child, { gracefulTimeoutMs: 400, forceTimeoutMs: 400 });
      }
      await finished;
    },
  };
  const watch = async (): Promise<void> => {
    const decoder = new TextDecoder("latin1");
    try {
      for await (const chunk of child.stdout) read(decoder.decode(chunk, { stream: true }));
    } catch {
      // The pipe closes under us when mpv is killed.
    }
    await child.exited;
    unregister();
    await Promise.all([freeMemory(memory), unlink(socket).catch(() => undefined)]);
    if (live === trailer) live = null;
    if (!stopped) request.onEnd(memory !== null);
  };

  const finished = watch();
  live = trailer;
  return trailer;
}
