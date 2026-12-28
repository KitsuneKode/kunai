import { mediaKindsToProviderLane, providerPriorityForLane } from "@/domain/provider-lane";
import { isProviderEnabled } from "@/domain/provider/provider-switches";
import type { ProviderLane } from "@/domain/types";
import { checkSources } from "@/services/playback/source-check";
import type { KitsuneConfig } from "@kunai/config";
import type { CoreProviderModule, ProviderEngine } from "@kunai/core";

/** The first few in the user's own order: the ones a play would really reach. */
const TRIED_PER_LANE = 3;

export type LiveCheckArea = "Catalogs" | "Film sources" | "Anime sources";

export type LiveCheck = {
  readonly area: LiveCheckArea;
  readonly state: "ok" | "problem" | "skipped";
  readonly detail: string;
  readonly fix?: string;
};

type SourceModule = Pick<CoreProviderModule, "providerId" | "manifest">;

export type LiveCheckDependencies = {
  readonly config: KitsuneConfig;
  readonly modules: readonly SourceModule[];
  readonly engine: Pick<ProviderEngine, "resolve">;
  readonly filmCatalog: () => Promise<object>;
  readonly animeCatalog: () => Promise<object>;
  readonly now?: () => number;
};

const CONNECTION_FIX = "Check your internet connection, then run kunai doctor again.";

const AREAS = ["Catalogs", "Film sources", "Anime sources"] as const satisfies LiveCheckArea[];

function seconds(ms: number): string {
  return `${Math.max(0.1, ms / 1000).toFixed(1)} s`;
}

async function answers(ask: () => Promise<object>): Promise<boolean> {
  return ask().then(
    () => true,
    () => false,
  );
}

async function checkCatalogs(deps: LiveCheckDependencies): Promise<LiveCheck> {
  const [films, anime] = await Promise.all([answers(deps.filmCatalog), answers(deps.animeCatalog)]);
  if (films && anime) {
    return { area: "Catalogs", state: "ok", detail: "Films and anime can be searched" };
  }
  if (!films && !anime) {
    return {
      area: "Catalogs",
      state: "problem",
      detail: "Neither TMDB nor AniList answered",
      fix: CONNECTION_FIX,
    };
  }
  return {
    area: "Catalogs",
    state: "problem",
    detail: films ? "AniList did not answer" : "TMDB did not answer",
    fix: films
      ? "Anime search may be thin until AniList is back. Try again in a few minutes."
      : 'Some networks block TMDB. In Settings, turn on "Look up addresses privately", or add your own TMDB key.',
  };
}

/** Try the lane's first few sources together and stop as soon as one has the video. */
async function checkLane(
  deps: LiveCheckDependencies,
  lane: ProviderLane,
  area: LiveCheckArea,
): Promise<LiveCheck> {
  const inLane = new Map(
    deps.modules
      .filter(({ manifest }) => mediaKindsToProviderLane(manifest.mediaKinds) === lane)
      .map((module) => [String(module.providerId), module.manifest.displayName]),
  );
  const order = new Set([...providerPriorityForLane(deps.config, lane), ...inLane.keys()]);
  const tried = [...order]
    .filter((id) => inLane.has(id) && isProviderEnabled(deps.config.disabledProviders, id))
    .slice(0, TRIED_PER_LANE);
  if (tried.length === 0) {
    return {
      area,
      state: "problem",
      detail: "Every one is turned off",
      fix: "Type /providers in Kunai and turn one on.",
    };
  }

  const answered = new AbortController();
  const found: { readonly id: string; readonly ms: number }[] = [];
  await checkSources(
    { engine: deps.engine, record: () => undefined, ...(deps.now ? { now: deps.now } : null) },
    tried.map((id) => ({ id, lane })),
    answered.signal,
    (id, check) => {
      if (check.state !== "works") return;
      found.push({ id, ms: check.ms });
      answered.abort();
    },
  );
  const [winner] = found;
  if (winner) {
    return {
      area,
      state: "ok",
      detail: `${inLane.get(winner.id)} found a video in ${seconds(winner.ms)}`,
    };
  }
  const names = tried.map((id) => inLane.get(id));
  return {
    area,
    state: "problem",
    detail: `No video from ${new Intl.ListFormat("en", { type: "disjunction" }).format(names.map(String))}`,
    fix: "Type /sources in Kunai to try them all and pick one that works.",
  };
}

export const OFFLINE_CHECKS: readonly LiveCheck[] = AREAS.map((area) => ({
  area,
  state: "skipped",
  detail: "Offline mode is on",
}));

/** Whether titles can be found and played right now. Writes nothing. */
export async function runLiveChecks(deps: LiveCheckDependencies): Promise<readonly LiveCheck[]> {
  if (deps.config.offlineMode) return OFFLINE_CHECKS;
  const checks = await Promise.all([
    checkCatalogs(deps),
    checkLane(deps, "series", "Film sources"),
    checkLane(deps, "anime", "Anime sources"),
  ]);
  if (checks.some(({ state }) => state === "ok")) return checks;
  // Nothing answered at all: that is the connection, not each source in turn.
  return checks.map(({ area, state, detail }) =>
    area === "Catalogs" ? { area, state, detail, fix: CONNECTION_FIX } : { area, state, detail },
  );
}
