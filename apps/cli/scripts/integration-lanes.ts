/**
 * Runs the integration suite as a few `bun test` processes side by side.
 *
 * Each file in that suite mostly waits on a child process (pwsh, bash, mpv), so
 * running the files one after another left the machine idle: on the Linux
 * runner the suite was 298 s of a 321 s job. Separate processes, rather than
 * Bun's `--parallel` workers, because the native mpv tests need a process each.
 */
/** Measured seconds per slow file, so no lane collects all of them. */
export const INTEGRATION_TIMINGS_FILE = "test/integration-timings.json";
const MAX_LANES = 3;

/**
 * These build into or read the checkout's own `dist/`. Two at once delete each
 * other's output, so they share one process of their own.
 */
export const SHARED_DIST_FILES: readonly string[] = [
  "compiled-binary-smoke",
  "native-installer-docker",
  "npm-global-install",
  "npm-pack-guard",
  "release-build",
].map((name) => `test/integration/${name}.test.ts`);

const integrationFile = (name: string) => `test/integration/${name}.test.ts`;

/**
 * Files CI runs in a job of their own instead of on every machine. `pwsh` tests
 * install.ps1, `installer` tests install.sh, `mpv` needs a real player.
 */
export const INTEGRATION_SETS = {
  pwsh: ["install-scripts-pwsh", "install-scripts-pwsh-lifecycle"].map(integrationFile),
  // The two halves of `pwsh`: each is slow enough to need a machine of its own.
  "pwsh-install": [integrationFile("install-scripts-pwsh")],
  "pwsh-lifecycle": [integrationFile("install-scripts-pwsh-lifecycle")],
  installer: ["install-scripts", "signed-installers", "installer-analytics-privacy"].map(
    integrationFile,
  ),
  mpv: [
    "mpv-ipc-endpoint-native",
    "original-audio-native",
    "persistent-mpv-local-transition-native",
    "stream-recovery-native",
    "video-decode-readiness-native",
  ].map(integrationFile),
} as const satisfies Record<string, readonly string[]>;

/** The files of the named sets. An unknown or missing name throws, so a typo cannot skip tests. */
export function integrationSetFiles(names: readonly string[]): readonly string[] {
  if (names.length === 0) throw new Error("name at least one integration set");
  return names.flatMap((name) => {
    if (!Object.hasOwn(INTEGRATION_SETS, name)) {
      const known = Object.keys(INTEGRATION_SETS).join("|");
      throw new Error(`unknown integration set ${JSON.stringify(name)} (expected ${known})`);
    }
    return INTEGRATION_SETS[name as keyof typeof INTEGRATION_SETS];
  });
}

/**
 * What `KUNAI_INTEGRATION_SKIP` leaves to other CI jobs: `all`, or the files of
 * its comma-separated sets. Unset runs everything.
 */
export function skippedIntegrationFiles(
  env: NodeJS.ProcessEnv = process.env,
): "all" | readonly string[] {
  const value = env.KUNAI_INTEGRATION_SKIP;
  if (value === "all") return value;
  return value ? integrationSetFiles(value.split(",")) : [];
}

export type Shard = { readonly index: number; readonly count: number };

/** One core stays free for the children the tests start. */
export function integrationLaneCount(cores: number): number {
  return Math.min(MAX_LANES, Math.max(1, cores - 1));
}

/**
 * The shard this run was given, or null when the arguments pick tests
 * themselves (a path, `-t`, `--update-timings`) and must stay in one process.
 */
export function shardForLanes(args: readonly string[]): Shard | null {
  let shard: Shard = { index: 1, count: 1 };
  for (const arg of args) {
    if (/^--timeout=\d+$/.test(arg)) continue;
    const match = /^--shard=(\d+)\/(\d+)$/.exec(arg);
    if (!match) return null;
    shard = { index: Number(match[1]), count: Number(match[2]) };
  }
  return shard;
}

/** Split one shard into `lanes` smaller ones that cover exactly the same files. */
export function laneShards(shard: Shard, lanes: number): readonly Shard[] {
  return Array.from({ length: lanes }, (_, lane) => ({
    index: (shard.index - 1) * lanes + lane + 1,
    count: shard.count * lanes,
  }));
}

/** The arguments of every process one shard starts; shard 1 also owns the `dist/` files. */
export function laneCommands(
  shard: Shard,
  lanes: number,
  skipped: readonly string[] = [],
): readonly (readonly string[])[] {
  const commands: (readonly string[])[] = laneShards(shard, lanes).map((lane) => [
    "test/integration",
    ...[...SHARED_DIST_FILES, ...skipped].map((file) => `--path-ignore-patterns=${file}`),
    `--shard=${lane.index}/${lane.count}`,
    `--timings=${INTEGRATION_TIMINGS_FILE}`,
  ]);
  return shard.index === 1 ? [...commands, SHARED_DIST_FILES] : commands;
}

/**
 * Output is held per lane and printed whole, so two files never interleave.
 * An interrupted run (a CI step timeout) prints what every lane had so far.
 */
export async function runIntegrationLanes(
  command: readonly string[],
  laneArgs: readonly (readonly string[])[],
  cwd: string,
): Promise<number> {
  const lanes = laneArgs.map((args) => {
    const child = Bun.spawn([...command, ...args], {
      cwd,
      env: process.env,
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
    });
    const chunks: Uint8Array[] = [];
    const collect = async (stream: ReadableStream<Uint8Array>) => {
      for await (const chunk of stream) chunks.push(chunk);
    };
    const print = () => process.stdout.write(Buffer.concat(chunks.splice(0)));
    const done = Promise.all([collect(child.stdout), collect(child.stderr), child.exited]).then(
      ([, , code]) => {
        print();
        return code;
      },
    );
    return { child, print, done };
  });
  const stop = (signal: NodeJS.Signals) => {
    for (const lane of lanes) {
      lane.print();
      lane.child.kill(signal);
    }
  };
  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));
  const codes = await Promise.all(lanes.map((lane) => lane.done));
  return codes.find((code) => code !== 0) ?? 0;
}
