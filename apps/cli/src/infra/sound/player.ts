// Plays a short sound with whatever this computer already has
//
// No library and no decoder: a WAV file and the player the system ships. Linux
// and macOS start one small process per sound. Windows only has PowerShell,
// which takes most of a second to start, so there one is kept open and is told
// what to play. Nothing here ever fails loudly: no player means no sound.

import { join } from "node:path";

import { scrubbedChildEnv } from "@/infra/os/child-env";
import { whichLive } from "@/infra/os/which";

type Child = {
  readonly exited: Promise<number>;
  readonly kill: () => void;
  readonly unref: () => void;
  readonly stdin?: { write(data: string): void; flush(): void } | null;
  readonly stdout?: ReadableStream<Uint8Array> | null;
};

export type SoundRuntime = {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly which: (command: string) => string | null;
  readonly spawn: (command: readonly string[], talk: boolean) => Child;
  readonly save: (path: string, bytes: Uint8Array) => Promise<void>;
};

const systemRuntime: SoundRuntime = {
  platform: process.platform,
  env: process.env,
  which: whichLive,
  spawn: (command, talk) => {
    const env = scrubbedChildEnv();
    return talk
      ? Bun.spawn([...command], { env, stdin: "pipe", stdout: "pipe", stderr: "ignore" })
      : Bun.spawn([...command], { env, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  },
  save: async (path, bytes) => {
    await Bun.write(path, bytes);
  },
};

/** Best first. Each takes the file as its last argument and exits when it ends. */
const PLAYERS = [
  ["pw-play"],
  ["paplay"],
  ["aplay", "-q"],
  ["mpv", "--no-config", "--no-video", "--no-terminal", "--audio-display=no"],
] as const;

const WINDOWS_PLAYER = [
  "[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)",
  "$player = New-Object System.Media.SoundPlayer",
  "[Console]::Out.WriteLine('ready')",
  "while ($null -ne ($file = [Console]::In.ReadLine())) {",
  "  $player.Stop()",
  "  if ($file) { $player.SoundLocation = $file; $player.Load(); $player.Play() }",
  "}",
].join("\n");

/** Someone holding an arrow key down should not start fifty players. */
const MOST_AT_ONCE = 4;
/** A picture waiting for its sound waits this long and no longer. */
const LONGEST_WAIT_MS = 1_500;

export type SoundPlayer = {
  /** Resolves once a sound would start at once, or when it is no use waiting. */
  readonly ready: () => Promise<void>;
  /** `name` is the file it is kept under, so each sound is only made once. */
  readonly play: (name: string, make: () => Uint8Array) => Promise<void>;
  readonly quiet: () => void;
  readonly close: () => void;
};

function commandFor(runtime: SoundRuntime): readonly string[] | null {
  const { platform, env, which } = runtime;
  // The sound would come out of a computer nobody is sitting at.
  if (env.SSH_CONNECTION || env.SSH_TTY || env.CI) return null;
  if (platform === "win32") {
    const shell = which("powershell.exe") ?? which("pwsh.exe");
    return shell ? [shell, "-NoProfile", "-NonInteractive", "-Command", WINDOWS_PLAYER] : null;
  }
  if (platform === "darwin") return which("afplay") ? ["afplay"] : null;
  return PLAYERS.find(([command]) => which(command) !== null) ?? null;
}

/** Null when this computer has nothing to play a sound with. */
export function createSoundPlayer(
  directory: string,
  runtime: SoundRuntime = systemRuntime,
): SoundPlayer | null {
  const command = commandFor(runtime);
  if (!command) return null;
  const kept = new Set<string>();
  /** One at a time: a file written twice at once could be played half finished. */
  let saving: Promise<void> = Promise.resolve();
  const playing = new Set<Child>();
  let closed = false;

  const fileFor = async (name: string, make: () => Uint8Array): Promise<string> => {
    const path = join(directory, `${name}.wav`);
    const before = saving;
    const save = async () => {
      await before;
      if (kept.has(name)) return;
      await runtime.save(path, make());
      kept.add(name);
    };
    const saved = save();
    saving = saved.catch(() => {});
    await saved;
    return path;
  };

  const helper = runtime.platform === "win32" ? runtime.spawn(command, true) : null;
  helper?.unref();
  let helperGone = false;
  void helper?.exited.finally(() => {
    helperGone = true;
  });
  const tell = (line: string) => {
    if (!helper?.stdin || helperGone) return;
    helper.stdin.write(`${line}\n`);
    helper.stdin.flush();
  };
  const heard = helper?.stdout
    ? helper.stdout
        .getReader()
        .read()
        .then(() => undefined)
    : Promise.resolve();

  const quiet = () => {
    if (helper) tell("");
    for (const child of playing) child.kill();
    playing.clear();
  };

  return {
    ready: () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const enough = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, LONGEST_WAIT_MS);
        timer.unref();
      });
      return Promise.race([heard, enough]).finally(() => clearTimeout(timer));
    },
    async play(name, make) {
      try {
        const path = await fileFor(name, make);
        if (closed) return;
        if (helper) {
          tell(path);
          return;
        }
        if (playing.size >= MOST_AT_ONCE) return;
        const child = runtime.spawn([...command, path], false);
        // Quitting Kunai does not wait for the end of a note.
        child.unref();
        playing.add(child);
        void child.exited.finally(() => playing.delete(child));
      } catch {
        // A full disk or a player that will not start. The picture says it all anyway.
      }
    },
    quiet,
    close() {
      if (closed) return;
      closed = true;
      quiet();
      helper?.kill();
    },
  };
}
