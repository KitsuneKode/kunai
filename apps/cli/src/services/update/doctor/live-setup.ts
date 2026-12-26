import { OFFLINE_CHECKS, runLiveChecks, type LiveCheck } from "./live-checks";

/** A question every catalog can answer, small enough to come back fast. */
const FILM_QUESTION = "/movie/550";
const ANIME_QUESTION = "query { Media(id: 21, type: ANIME) { id } }";
const CATALOG_TIMEOUT_MS = 8_000;
/** The checks stop each source at 20 s; the engine must not give up before that. */
const ATTEMPT_TIMEOUT_MS = 20_000;

/**
 * The sources and catalogs as the app would use them, with the user's settings
 * read from disk. No container: opening one would migrate the profile, and
 * doctor only looks.
 */
export async function checkLive(): Promise<readonly LiveCheck[]> {
  const [
    config,
    core,
    relay,
    { getKunaiPaths },
    bootstrap,
    { createProviderPrioritySnapshot },
    { createSourceUpdates, loadAddedSources },
    { sourcePackStore },
    tmdb,
    { postAniListGraphql },
  ] = await Promise.all([
    import("@kunai/config"),
    import("@kunai/core"),
    import("@kunai/relay"),
    import("@kunai/storage"),
    import("@/container/bootstrap-providers"),
    import("@/services/providers/provider-priority"),
    import("@/services/providers/source-updates"),
    import("@/services/providers/source-pack"),
    import("@/services/catalog/tmdb-proxy"),
    import("@/services/catalog/anilist-client"),
  ]);
  const saved = await Bun.file(getKunaiPaths().configPath)
    .json()
    .catch(() => ({}));
  const settings = config.mergeKitsuneConfig(
    config.DEFAULT_CONFIG,
    config.parseKitsuneConfigPartial(saved),
  );
  // Before any source update is loaded: one that fails is written down as refused.
  if (settings.offlineMode) return OFFLINE_CHECKS;
  tmdb.setTmdbUserKeySource(() => settings.tmdbApiKey);

  const dohResolver = bootstrap.createProviderDnsResolver(
    () => settings.providerDns,
    () => undefined,
  );
  core.setProviderDohResolver(dohResolver);
  const bundled = await bootstrap.loadProductionProviderModules(
    createProviderPrioritySnapshot(settings),
  );
  const store = sourcePackStore();
  const { modules } = createSourceUpdates({
    bundled,
    added: await loadAddedSources(store, bundled),
    store,
    automatic: () => false,
    offline: () => true,
  });
  const engine = core.createProviderEngine({
    modules,
    attemptTimeoutMs: ATTEMPT_TIMEOUT_MS,
    fetch: (providerId) =>
      relay.createRelayFetchPort({
        providerId,
        dohResolver,
        registry: relay.buildProviderRelayRegistry(modules),
        relayConfig: settings.providerRelay,
        env: {
          baseUrl: process.env.KUNAI_RELAY_BASE_URL,
          token: process.env.KUNAI_RELAY_TOKEN,
        },
      }),
  });

  return runLiveChecks({
    config: settings,
    modules,
    engine,
    filmCatalog: async () => ({
      answer: await tmdb.fetchTmdbJsonWithFallback(FILM_QUESTION, undefined, CATALOG_TIMEOUT_MS),
    }),
    animeCatalog: () =>
      postAniListGraphql({ query: ANIME_QUESTION }, { timeoutMs: CATALOG_TIMEOUT_MS }),
  });
}
