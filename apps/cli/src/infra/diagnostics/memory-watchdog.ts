// Always-on memory safety net. A runaway (e.g. the closed-terminal anime-mode
// loop) can JAM the main event loop with synchronous allocation — so signal
// handlers and `setInterval`-based caps never fire, and RSS climbs into the tens
// of GB until it takes down the machine. The watchdog runs on a SEPARATE Worker
// thread, so it keeps polling RSS even while the main thread is jammed, and
// `SIGKILL`s the process if it crosses a cap (SIGKILL is uncatchable, so it works
// regardless of event-loop state). Disable with KUNAI_NO_MEMORY_GUARD=1.
//
// The worker is a file, not code in a string: code in a string would make every
// compiled binary carry a JavaScript parser and interpreter (about 8 MB).

const DEFAULT_CAP_MB = 3072;
const REQUIRED_OVER_CAP_SAMPLES = 2;
const EMERGENCY_OVERSHOOT_MULTIPLIER = 1.5;

export type MemoryGuardDecision = {
  readonly terminate: boolean;
  readonly nextOverCapSamples: number;
  readonly reason: "below-cap" | "over-cap" | "sustained-over-cap" | "emergency-overshoot";
};

export function memoryCapMb(env: Record<string, string | undefined> = process.env): number {
  const raw = Number.parseInt(env.KUNAI_MEM_CAP_MB ?? "", 10);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_CAP_MB;
}

/** Parse VmRSS (in KB) from the contents of /proc/<pid>/status. */
export function parseVmRssKb(statusText: string): number | null {
  const match = statusText.match(/^VmRSS:\s+(\d+)\s*kB/m);
  return match?.[1] ? Number.parseInt(match[1], 10) : null;
}

export function exceedsMemoryCap(rssBytes: number, capMb: number): boolean {
  return rssBytes / 1048576 >= capMb;
}

export function shouldTerminateMemoryGuard(input: {
  readonly rssMb: number;
  readonly capMb: number;
  readonly previousOverCapSamples: number;
}): MemoryGuardDecision {
  if (input.rssMb < input.capMb) {
    return { terminate: false, nextOverCapSamples: 0, reason: "below-cap" };
  }
  const nextOverCapSamples = input.previousOverCapSamples + 1;
  if (input.rssMb >= input.capMb * EMERGENCY_OVERSHOOT_MULTIPLIER) {
    return { terminate: true, nextOverCapSamples, reason: "emergency-overshoot" };
  }
  if (nextOverCapSamples >= REQUIRED_OVER_CAP_SAMPLES) {
    return { terminate: true, nextOverCapSamples, reason: "sustained-over-cap" };
  }
  return { terminate: false, nextOverCapSamples, reason: "over-cap" };
}

/**
 * Start the watchdog thread (no-op when disabled). The caller builds the Worker,
 * because the path must be written out next to the entrypoint for the compiler to
 * find it.
 */
export function installMemoryWatchdog(createWorker: () => Worker): void {
  if (process.env.KUNAI_NO_MEMORY_GUARD === "1") return;
  try {
    const worker = createWorker();
    // The local JavaScript bundle has no worker file; it runs without the guard.
    worker.addEventListener("error", (event) => event.preventDefault());
    // Never let the watchdog keep the process alive on its own.
    worker.unref();
  } catch {
    // No Worker support in this runtime.
  }
}
