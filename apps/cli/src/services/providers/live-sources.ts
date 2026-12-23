import type { CoreProviderModule } from "@kunai/core";

/**
 * The bundled sources, able to change under a running app.
 *
 * The engine, the registry and playback keep the same module objects for the
 * whole session. Each call goes to the newest version of that source, and a call
 * already running finishes on the version it began with.
 */
export type LiveSources = {
  readonly modules: readonly CoreProviderModule[];
  /** Use these versions. A source missing here goes back to its bundled one. */
  readonly use: (updated: readonly CoreProviderModule[]) => void;
};

export function createLiveSources(
  bundled: readonly CoreProviderModule[],
  /** Awaited before each call, so the first search already uses an installed update. */
  ready: () => Promise<void>,
): LiveSources {
  const current = new Map(bundled.map((module) => [module.providerId, module]));
  const live = (original: CoreProviderModule): CoreProviderModule => {
    const id = original.providerId;
    const now = () => current.get(id) ?? original;
    return {
      providerId: id,
      get manifest() {
        return now().manifest;
      },
      async resolve(input, context) {
        await ready();
        return now().resolve(input, context);
      },
      // Present only when the source has it: callers check before they call.
      get search(): CoreProviderModule["search"] {
        if (!now().search) return undefined;
        return async (input, context) => {
          await ready();
          return (await now().search?.(input, context)) ?? null;
        };
      },
      get listEpisodes(): CoreProviderModule["listEpisodes"] {
        if (!now().listEpisodes) return undefined;
        return async (input, context) => {
          await ready();
          return (await now().listEpisodes?.(input, context)) ?? null;
        };
      },
    };
  };
  return {
    modules: bundled.map(live),
    use(updated) {
      for (const module of bundled) current.set(module.providerId, module);
      // The app only knows the settings, order and history of sources it shipped with.
      for (const module of updated) {
        if (current.has(module.providerId)) current.set(module.providerId, module);
      }
    },
  };
}
