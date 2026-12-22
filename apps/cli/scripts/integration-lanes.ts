/**
 * Runs the integration suite as a few `bun test` processes side by side.
 *
 * Each file in that suite mostly waits on a child process (pwsh, bash, mpv), so
 * running the files one after another left the machine idle: on the Linux
 * runner the suite was 298 s of a 321 s job. Separate processes, rather than
 * Bun's `--parallel` workers, because the native mpv tests need a process each.
 */
import { join } from "node:path";

/** Measured seconds per slow file, so no lane collects all of them. */
export const INTEGRATION_TIMINGS_FILE = "test/integration-timings.json";
const MAX_LANES = 3;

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

/**
 * Output is held per lane and printed whole, so two files never interleave.
 * An interrupted run (a CI step timeout) prints what every lane had so far.
 */
export async function runIntegrationLanes(
  command: readonly string[],
  shards: readonly Shard[],
  cwd: string,
): Promise<number> {
  const lanes = shards.map((shard) => {
    const child = Bun.spawn(
      [
        ...command,
        `--shard=${shard.index}/${shard.count}`,
        `--timings=${join(cwd, INTEGRATION_TIMINGS_FILE)}`,
      ],
      { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore" },
    );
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
