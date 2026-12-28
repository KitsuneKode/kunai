/**
 * Plays a few seconds from every shipped source and prints who works, fastest first.
 *
 *   bun run providers:check            every source
 *   bun run providers:check movy anime some sources, or a whole lane
 *
 * Four run at once. Anything that fails is tried again with less running beside
 * it, because a source that only loses a race for bandwidth is slow, not broken.
 * A full run requires ten distinct film/TV sources, ten anime sources and YouTube.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  PROVIDER_ROSTER,
  type ProviderLane,
  type ProviderRosterEntry,
} from "@kunai/providers/roster";

import { checkRow, type CheckRow, floorProblems, formatCheck } from "./provider-check-report";

const AT_ONCE = 4;
const RETRIES_AT_ONCE = 2;
const MATRIX = join(import.meta.dir, "provider-matrix.smoke.ts");

async function play(id: string, lane: ProviderLane, dir: string): Promise<CheckRow> {
  const artifact = join(dir, `${id}-${crypto.randomUUID()}.json`);
  const child = Bun.spawn(["bun", MATRIX, id], {
    env: { ...process.env, KUNAI_MATRIX_PLAYBACK: "1", KUNAI_MATRIX_ARTIFACT: artifact },
    stdout: "ignore",
    stderr: "ignore",
  });
  await child.exited;
  const file = Bun.file(artifact);
  return checkRow(id, lane, (await file.exists()) ? await file.json() : undefined);
}

const wanted = new Set(process.argv.slice(2));
const entries = PROVIDER_ROSTER.filter(
  ({ id, lane }) => wanted.size === 0 || wanted.has(id) || wanted.has(lane),
);
if (entries.length === 0) {
  console.error(`No such source. Known: ${PROVIDER_ROSTER.map(({ id }) => id).join(", ")}`);
  process.exit(2);
}

const dir = await mkdtemp(join(tmpdir(), "kunai-provider-check-"));
try {
  const rows = new Map<string, CheckRow>();
  const playAll = async (sources: readonly ProviderRosterEntry[], atOnce: number) => {
    const queue = [...sources];
    await Promise.all(
      Array.from({ length: atOnce }, async () => {
        for (let entry = queue.shift(); entry; entry = queue.shift())
          rows.set(entry.id, await play(entry.id, entry.lane, dir));
      }),
    );
  };
  await playAll(entries, AT_ONCE);
  await playAll(
    entries.filter(({ id }) => !rows.get(id)?.plays),
    RETRIES_AT_ONCE,
  );

  const results = [...rows.values()];
  console.log(formatCheck(results));
  const lanes = (["series", "anime", "youtube"] as const).filter(
    (lane) => wanted.size === 0 || wanted.has(lane),
  );
  const problems = floorProblems(results, lanes);
  for (const problem of problems) console.error(problem);
  process.exitCode = problems.length > 0 ? 1 : 0;
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
