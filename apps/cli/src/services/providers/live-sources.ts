import type { CoreProviderModule } from "@kunai/core";

/**
 * The app's sources, able to change under a running app.
 *
 * The engine, the registry and playback keep the same module objects for the
 * whole session. Each call goes to the newest version of that source, and a call
 * already running finishes on the version it began with.
 */
export type LiveSources = {
  readonly modules: readonly CoreProviderModule[];
  /** Use these versions. A source missing here goes back to its bundled one, if it has one. */
  readonly use: (updated: readonly CoreProviderModule[]) => void;
  /** False for a source whose update was taken back. */
  readonly has: (providerId: string) => boolean;
};

export function createLiveSources(
  bundled: readonly CoreProviderModule[],
  /** Awaited before each call, so the first search already uses an installed update. */
  ready: () => Promise<void>,
  /** Sources only the installed update has. Taken away with it, they stop answering. */
  added: readonly CoreProviderModule[] = [],
): LiveSources {
  const all = [...bundled, ...added];
  const known = new Set(all.map(({ providerId }) => providerId));
  const current = new Map<string, CoreProviderModule>(
    all.map((module) => [module.providerId, module]),
  );
  const live = (original: CoreProviderModule): CoreProviderModule => {
    const id = original.providerId;
    const now = () => current.get(id);
    return {
      providerId: id,
      get manifest() {
        return (now() ?? original).manifest;
      },
      async resolve(input, context) {
        await ready();
        const module = now();
        if (!module) throw new Error("This source came with an update that was taken back");
        return module.resolve(input, context);
      },
      // Present only when the source has it: callers check before they call.
      get search(): CoreProviderModule["search"] {
        if (!now()?.search) return undefined;
        return async (input, context) => {
          await ready();
          return (await now()?.search?.(input, context)) ?? null;
        };
      },
      get listEpisodes(): CoreProviderModule["listEpisodes"] {
        if (!now()?.listEpisodes) return undefined;
        return async (input, context) => {
          await ready();
          return (await now()?.listEpisodes?.(input, context)) ?? null;
        };
      },
    };
  };
  return {
    modules: all.map(live),
    has: (providerId) => current.has(providerId),
    use(updated) {
      current.clear();
      for (const module of bundled) current.set(module.providerId, module);
      // The lists of sources are made at start, so a new one joins them at the next start.
      for (const module of updated) {
        if (known.has(module.providerId)) current.set(module.providerId, module);
      }
    },
  };
}
