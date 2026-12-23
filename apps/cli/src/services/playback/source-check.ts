import type { ProviderLane } from "@/domain/types";
import type { ProviderEngine } from "@kunai/core";
import { checkTitleFor } from "@kunai/providers/check-titles";
import type { ProviderHealthDelta } from "@kunai/types";

/** Longer than playback waits, so a slow source reads as slow and not as broken. */
const CHECK_TIMEOUT_MS = 20_000;
/** Enough to finish fifteen sources quickly without crowding a small connection. */
const AT_ONCE = 4;

export type SourceCheck =
  | { readonly state: "checking" }
  | { readonly state: "works"; readonly ms: number }
  | { readonly state: "failed" };

export type SourceCheckDependencies = {
  readonly engine: Pick<ProviderEngine, "resolve">;
  readonly record: (delta: ProviderHealthDelta) => void;
  readonly now?: () => number;
  readonly deadline?: () => AbortSignal;
};

/**
 * Ask each source for a well-known title, the way playback would, and say how
 * it went as each one answers. The outcome counts towards the source's health,
 * so trying them also teaches Kunai which to use first.
 */
export async function checkSources(
  deps: SourceCheckDependencies,
  sources: readonly { readonly id: string; readonly lane: ProviderLane }[],
  signal: AbortSignal,
  onChange: (id: string, check: SourceCheck) => void,
): Promise<void> {
  const now = deps.now ?? (() => performance.now());
  const deadline = deps.deadline ?? (() => AbortSignal.timeout(CHECK_TIMEOUT_MS));
  const waiting = [...sources];
  const checkNext = async (): Promise<void> => {
    for (let source = waiting.shift(); source && !signal.aborted; source = waiting.shift()) {
      const { id, lane } = source;
      onChange(id, { state: "checking" });
      const startedAt = now();
      const works = await deps.engine
        .resolve(checkTitleFor(id, lane), id, AbortSignal.any([signal, deadline()]))
        .then((result) => result.streams.length > 0)
        .catch(() => false);
      if (signal.aborted) return;
      const ms = Math.round(now() - startedAt);
      onChange(id, works ? { state: "works", ms } : { state: "failed" });
      deps.record({
        providerId: id,
        outcome: works ? "success" : "failure",
        at: new Date().toISOString(),
        ...(works ? { resolveMs: ms } : null),
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, sources.length) }, checkNext));
}
