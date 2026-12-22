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
  /** Load the installed pack once. Called after the first frame, or by the first source call. */
  readonly ready: () => Promise<void>;
  readonly refresh: (why: SourceUpdateReason) => Promise<SourcePackUpdate>;
  readonly rollback: () => ReturnType<typeof rollbackSourcePack>;
  /** Commit time of the pack in use, in seconds. Null: the bundled sources. */
  readonly revision: () => number | null;
};

export function createSourceUpdates(input: {
  readonly bundled: readonly CoreProviderModule[];
  readonly store: SourcePackStore;
  /** The `sourceUpdates` setting. A person who asks is not stopped by it. */
  readonly automatic: () => boolean;
  readonly offline: () => boolean;
}): SourceUpdates {
  const { store } = input;
  let loading: Promise<void> | null = null;
  let lastUrgentAt = Number.NEGATIVE_INFINITY;
  const live = createLiveSources(input.bundled, () => ready());

  async function load(): Promise<void> {
    const pack = await loadActiveSourcePack(store);
    if (pack) live.use(pack.modules);
  }
  function ready(): Promise<void> {
    loading ??= load();
    return loading;
  }

  return {
    modules: live.modules,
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
