// The watchdog thread started by ./memory-watchdog.ts. It has its own event
// loop, so it still runs while the main one is jammed.
import { readFileSync } from "node:fs";

import { memoryCapMb, parseVmRssKb, shouldTerminateMemoryGuard } from "./memory-watchdog";

const SAMPLE_MS = 2_000;

function rssMb(): number {
  try {
    const kb = parseVmRssKb(readFileSync(`/proc/${process.pid}/status`, "utf8"));
    if (kb !== null) return kb / 1024;
  } catch {
    // Not Linux: ask the runtime instead.
  }
  return process.memoryUsage().rss / 1048576;
}

const capMb = memoryCapMb();
let overCapSamples = 0;
for (;;) {
  await Bun.sleep(SAMPLE_MS);
  const mb = rssMb();
  const decision = shouldTerminateMemoryGuard({
    rssMb: mb,
    capMb,
    previousOverCapSamples: overCapSamples,
  });
  overCapSamples = decision.nextOverCapSamples;
  if (!decision.terminate) continue;
  process.stderr.write(
    `\n[kunai] memory guard: RSS ${Math.round(mb)}MB >= cap ${capMb}MB (${decision.reason}) — terminating to protect your system. Set KUNAI_MEM_CAP_MB to adjust or KUNAI_NO_MEMORY_GUARD=1 to disable.\n`,
  );
  // SIGKILL cannot be caught, so it works whatever the main thread is doing.
  process.kill(process.pid, "SIGKILL");
}
