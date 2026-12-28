import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Real-mpv tier — the deepest "it actually works" the harness can reach.
 *
 *   generated mp4 (ffmpeg) → Bun.serve on 127.0.0.1 → fixture provider resolves
 *   the stream URL via KUNAI_SMOKE_MEDIA_BASE → the app spawns the REAL mpv
 *   through a PATH wrapper that adds --vo=null --ao=null → mpv decodes real
 *   bytes → Kunai's own IPC client reads time-pos → history row lands in
 *   SQLite.
 *
 * Two independent witnesses, so "playback" is never claimed on argv alone:
 *   1. the mpv IPC socket's `time-pos` advancing (mpv says it played), and
 *   2. the app's own watch-progress/history write (Kunai says it noticed).
 *
 * Opt-in like every heavy tier: `KUNAI_REAL_MPV=1` AND `mpv`/`ffmpeg`/`tmux`
 * on PATH. Missing tools fail an explicitly requested run. Headless flags ride on the wrapper so the
 * app's own argv stays untouched.
 */
import type { Socket } from "bun";

import {
  createIsolatedCliProfile,
  disposeIsolatedCliProfile,
} from "../integration/helpers/isolated-container";
import { startTmuxSession, type TmuxSession, type TmuxSessionOptions } from "./tmux-session";

// The app rejects provider notices of 30 seconds or less. Play a longer
// synthetic movie at 5x so it still takes about eight seconds to finish.
const MEDIA_SECONDS = 40;

export function realMpvRequested(): boolean {
  return process.env.KUNAI_REAL_MPV === "1";
}

function realMpvStatus(): { ok: true } | { ok: false; reason: string } {
  if (!realMpvRequested()) {
    return { ok: false, reason: "KUNAI_REAL_MPV=1 not set" };
  }
  if (!Bun.which("mpv")) return { ok: false, reason: "mpv not on PATH" };
  if (!Bun.which("ffmpeg")) return { ok: false, reason: "ffmpeg not on PATH" };
  if (!Bun.which("tmux")) return { ok: false, reason: "tmux not on PATH" };
  return { ok: true };
}

export interface RealMpvSession {
  readonly session: TmuxSession;
  /** mpv's own word: current time-pos in seconds, or null if no socket yet. */
  mpvTimePos(): Promise<number | null>;
  /** Generated fixture media location (inside the sandbox). */
  readonly mediaDir: string;
  stop(): Promise<void>;
}

async function generateMedia(path: string): Promise<void> {
  const ffmpeg = Bun.which("ffmpeg");
  if (!ffmpeg) throw new Error("ffmpeg not on PATH");
  const proc = Bun.spawn(
    [
      ffmpeg,
      "-y",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=320x240:rate=10:duration=${MEDIA_SECONDS}`,
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:duration=${MEDIA_SECONDS}`,
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-loglevel",
      "error",
      path,
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  const err = await new Response(proc.stderr).text();
  const code = await proc.exited;
  if (code !== 0 || !existsSync(path)) {
    throw new Error(`ffmpeg fixture generation failed (${code}): ${err.trim()}`);
  }
}

/**
 * Start an L3 tmux session whose playback path ends at REAL mpv decoding a
 * generated file over loopback HTTP. Everything the tmux driver provides —
 * seeded profile, fixture providers, real keystrokes — applies unchanged; the
 * only difference is who answers `mpv` on PATH and where stream URLs point.
 */
export async function startRealMpvSession(
  options: Omit<TmuxSessionOptions, "fakeMpv" | "profile" | "pathPrefix"> = {},
): Promise<RealMpvSession> {
  const status = realMpvStatus();
  if (!status.ok) throw new Error(`real-mpv tier unavailable: ${status.reason}`);

  const profile = createIsolatedCliProfile(options.name ?? "real-mpv");

  const mediaDir = join(profile.rootDir, "media");
  const binDir = join(profile.rootDir, "real-mpv-bin");
  // Unix sockets have a ~100-byte path budget. A profile nested under CI's
  // TMPDIR (or macOS's /var/folders/...) cannot reliably fit even a short name.
  // This POSIX-only tmux tier owns a separate, short 0700 IPC sandbox; it never
  // puts a socket directly in the shared temp directory.
  let ipcRoot = "";

  const mediaPath = join(mediaDir, "fixture.mp4");
  let server: ReturnType<typeof Bun.serve> | null = null;
  let session: TmuxSession;
  try {
    mkdirSync(mediaDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    ipcRoot = mkdtempSync("/tmp/kunai-mpv-");
    const runDir = join(ipcRoot, "run");
    const tmpDir = join(ipcRoot, "tmp");
    mkdirSync(runDir, { mode: 0o700 });
    mkdirSync(tmpDir, { mode: 0o700 });
    await generateMedia(mediaPath);

    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response(Bun.file(mediaPath), { headers: { "content-type": "video/mp4" } }),
    });

    // realMpvStatus() already gated on mpv — narrow without re-checking PATH.
    const realMpv = Bun.which("mpv");
    if (!realMpv) {
      throw new Error("real-mpv tier requires `mpv` on PATH (gate: KUNAI_REAL_MPV=1)");
    }
    writeFileSync(
      join(binDir, "mpv"),
      `#!/bin/sh\nexec ${JSON.stringify(realMpv)} --vo=null --ao=null --speed=5 "$@"\n`,
      { mode: 0o755 },
    );

    session = await startTmuxSession({
      ...options,
      profile,
      fakeMpv: false,
      pathPrefix: binDir,
      env: {
        // Fixture stream URLs remap onto the loopback server.
        KUNAI_SMOKE_MEDIA_BASE: `http://127.0.0.1:${server.port}`,
        // Land the IPC socket inside the sandbox so the witness can find it.
        XDG_RUNTIME_DIR: runDir,
        TMPDIR: tmpDir,
        ...options.env,
      },
    });
  } catch (error) {
    // Any failure before the session owns the profile must not leak either
    // the server or the sandbox.
    server?.stop(true);
    try {
      disposeIsolatedCliProfile(profile);
    } finally {
      if (ipcRoot) rmSync(ipcRoot, { recursive: true, force: true });
    }
    throw error;
  }

  return {
    session,
    mediaDir,
    mpvTimePos: () => readMpvTimePos(ipcRoot),
    async stop() {
      try {
        await session.stop();
      } finally {
        try {
          server.stop(true);
        } finally {
          rmSync(ipcRoot, { recursive: true, force: true });
        }
      }
    },
  };
}

/** Discover the Kunai mpv IPC socket inside the sandbox and ask for time-pos. */
async function readMpvTimePos(ipcRoot: string): Promise<number | null> {
  const candidates = [join(ipcRoot, "run", "kunai"), join(ipcRoot, "tmp", "kunai-ipc")];
  for (const dir of candidates) {
    if (!existsSync(dir)) continue;
    const socks = readdirSync(dir).filter((f) => f.startsWith("kunai-mpv-") && f.endsWith(".sock"));
    for (const sock of socks) {
      const pos = await queryTimePos(join(dir, sock));
      if (pos !== null) return pos;
    }
  }
  return null;
}

async function queryTimePos(socketPath: string): Promise<number | null> {
  try {
    const response = await new Promise<string>((resolvePromise, reject) => {
      let sock: Socket | undefined;
      let buffer = "";
      // Every exit path closes the socket AND clears the deadline — leaving
      // either behind leaks an fd or fires a reject on an already-settled
      // promise (harmless but noisy).
      const cleanup = () => {
        clearTimeout(timer);
        try {
          sock?.end();
        } catch {
          // already closed
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("time-pos query timed out"));
      }, 3000);
      Bun.connect({
        unix: socketPath,
        socket: {
          data(socket, data) {
            buffer += data.toString("utf8");
            const nl = buffer.indexOf("\n");
            if (nl >= 0) {
              cleanup();
              resolvePromise(buffer.slice(0, nl));
            }
          },
          error(_socket, err) {
            cleanup();
            reject(err);
          },
          connectError(_socket, err) {
            cleanup();
            reject(err);
          },
          open(socket) {
            sock = socket;
            socket.write(`${JSON.stringify({ command: ["get_property", "time-pos"] })}\n`);
          },
        },
      }).catch((err: unknown) => {
        cleanup();
        reject(err);
      });
    });
    const parsed: unknown = JSON.parse(response);
    // mpv IPC answers {data, error}; narrow the field, don't assert the shape.
    if (typeof parsed !== "object" || parsed === null || !("data" in parsed)) return null;
    return typeof parsed.data === "number" ? parsed.data : null;
  } catch {
    return null;
  }
}
