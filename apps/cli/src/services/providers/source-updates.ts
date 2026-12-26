import { isRetiredProductionProviderId } from "@kunai/config";
import type { CoreProviderModule } from "@kunai/core";

import { createLiveSources } from "./live-sources";
import {
  activeSourcePack,
  loadActiveSourcePack,
  rollbackSourcePack,
  updateSourcePack,
  type SourcePackStore,
  type SourcePackUpdate,
} from "./source-pack";

const BACKGROUND_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** A source just failed here, so a fix may already be out. */
const URGENT_INTERVAL_MS = 15 * 60 * 1000;

export type SourceUpdateReason = "background" | "source-down" | "asked";

/** The running app's side of source packs: load the installed one, fetch newer ones, undo. */
export type SourceUpdates = {
  readonly modules: readonly CoreProviderModule[];
  /** False for a source whose update was taken back while the app runs. */
  readonly has: (providerId: string) => boolean;
  /** Load the installed pack once. Called after the first frame, or by the first source call. */
  readonly ready: () => Promise<void>;
  readonly refresh: (why: SourceUpdateReason) => Promise<SourcePackUpdate>;
  readonly rollback: () => ReturnType<typeof rollbackSourcePack>;
  /** Commit time of the pack in use, in seconds. Null: the bundled sources. */
  readonly revision: () => number | null;
};

/**
 * Sources the installed update has and this app did not ship with. The update is
 * run before the first screen only when it has one.
 */
export async function loadAddedSources(
  store: SourcePackStore,
  bundled: readonly CoreProviderModule[],
): Promise<readonly CoreProviderModule[]> {
  const shipped = new Set(bundled.map(({ providerId }) => providerId));
  const isNew = (id: string) => !shipped.has(id) && !isRetiredProductionProviderId(id);
  if (!activeSourcePack(store)?.sources.some(isNew)) return [];
  const pack = await loadActiveSourcePack(store);
  return (pack?.modules ?? []).filter(({ providerId }) => isNew(providerId));
}

export function createSourceUpdates(input: {
  readonly bundled: readonly CoreProviderModule[];
  /** From `loadAddedSources`. */
  readonly added?: readonly CoreProviderModule[];
  readonly store: SourcePackStore;
  /** The `sourceUpdates` setting. A person who asks is not stopped by it. */
  readonly automatic: () => boolean;
  readonly offline: () => boolean;
}): SourceUpdates {
  const { store } = input;
  let loading: Promise<void> | null = null;
  let lastUrgentAt = Number.NEGATIVE_INFINITY;
  const live = createLiveSources(input.bundled, () => ready(), input.added);

  async function load(): Promise<void> {
    const pack = await loadActiveSourcePack(store);
    // Another Kunai may have undone the update since this one read it at start.
    live.use(pack?.modules ?? []);
  }
  function ready(): Promise<void> {
    loading ??= load();
    return loading;
  }

  return {
    modules: live.modules,
    has: live.has,
    ready,
    revision: () => activeSourcePack(store)?.revision ?? null,
    async refresh(why) {
      if (input.offline()) return { status: "skipped" };
      if (why !== "asked" && !input.automatic()) return { status: "skipped" };
      if (why === "source-down") {
        if (store.now() - lastUrgentAt < URGENT_INTERVAL_MS) return { status: "skipped" };
        lastUrgentAt = store.now();
      }
      await ready();
      const result = await updateSourcePack(store, {
        asked: why === "asked",
        minIntervalMs: why === "source-down" ? URGENT_INTERVAL_MS : BACKGROUND_INTERVAL_MS,
      });
      if (result.status === "updated") live.use(result.modules);
      return result;
    },
    async rollback() {
      const result = await rollbackSourcePack(store);
      if (result === "none") return result;
      const pack = await loadActiveSourcePack(store);
      live.use(pack?.modules ?? []);
      return result;
    },
  };
}
