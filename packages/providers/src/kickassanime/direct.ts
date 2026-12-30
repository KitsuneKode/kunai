/**
 * KickAssAnime — an independent anime source with separate subtitle tracks.
 *
 * Shares nothing with Miruro: own catalog (slugs like `naruto-f3cf`), own site,
 * own player. Unlike AnimeGG it ships subtitles as `.vtt` tracks rather than
 * burned in, so it is the anime source that can offer a subtitle choice.
 *
 * Parsing lives in `site.ts`; this file is the runtime contract around it.
 */
import { createResolveTrace, type CoreProviderModule } from "@kunai/core";
import { ProviderHttpError, providerHttpErrorForStatus } from "@kunai/types";
import type {
  CachePolicy,
  ProviderEpisodeOption,
  ProviderResolveResult,
  ProviderRuntimeContext,
  ProviderSearchResult,
  ProviderSourceCandidate,
  ProviderTraceEvent,
  ProviderVariantCandidate,
  StreamCandidate,
  SubtitleCandidate,
  TitleIdentity,
} from "@kunai/types";

import { resolveAnimeAudioIntent } from "../shared/anime-audio-intent";
import { formatAnimeSourceDetail } from "../shared/anime-source-presentation";
import { directStreamFetchSignal } from "../shared/direct-stream-source";
import {
  detectHlsMasterDynamicRange,
  parseHlsMasterAudioRenditions,
  parseHlsMasterMaxHeight,
  readPlaybackMaster,
  type HlsAudioRendition,
} from "../shared/hls-ladder";
import { getEffectiveProviderMirrors } from "../shared/hotfix-runtime";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
import { normalizeTitleKey } from "../shared/provider-title-match";
import { verifyCandidateStream } from "../shared/resolve-gate";
import { createExhaustedResult, emitTraceEvent } from "../shared/resolve-helpers";
import {
  createSourceCandidateFromStream,
  createStreamId,
  createVariantCandidateFromStream,
} from "../shared/source-inventory";
import { selectReadyStream } from "../shared/startup-selection";
import { inferSubtitleFormat, normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { trimTrailingSlashes } from "../shared/trim-trailing-slashes";
import { CHROME_124_USER_AGENT } from "../shared/user-agent";
import { kickassanimeManifest, KICKASSANIME_PROVIDER_ID } from "./manifest";
import {
  kaaEpisodeNumbers,
  kaaPageForEpisode,
  parseKaaEpisodePage,
  parseKaaPlayerPage,
  isKaaSearchResponse,
  parseKaaSearchResults,
  parseKaaServers,
  type KaaSearchResult,
  type KaaServer,
} from "./site";

export { KICKASSANIME_PROVIDER_ID };

const PRIMARY_BASE = "https://kaa.al";
/** Still redirects to whatever the current domain is; asked only when kaa.lt fails. */
const REDIRECTING_ALIAS = "https://kickass-anime.ro/";
const KAA_FETCH_TIMEOUT_MS = 12_000;
const USER_AGENT = CHROME_124_USER_AGENT;

/** The only server names whose HLS cat-player stream played end to end; see the manifest notes. */
const PLAYABLE_SERVERS = new Set(["vidstreaming", "catstream"]);

function isPlayableServer(server: KaaServer): boolean {
  return PLAYABLE_SERVERS.has(server.name.trim().toLowerCase());
}

const SUB_LOCALE = "ja-JP";
const DUB_LOCALE = "en-US";

let currentBase = PRIMARY_BASE;
let lastHotfixSignature = "";

function effectiveKaaMirrors(): readonly string[] {
  return getEffectiveProviderMirrors(KICKASSANIME_PROVIDER_ID, [PRIMARY_BASE]).map((u) =>
    trimTrailingSlashes(u),
  );
}

export function effectiveKaaBase(): string {
  const mirrors = effectiveKaaMirrors();
  const sig = mirrors.join("|");
  if (sig !== lastHotfixSignature) {
    lastHotfixSignature = sig;
    if (mirrors[0]) currentBase = mirrors[0];
  }
  return currentBase;
}

type Requester = (input: string, init?: RequestInit) => Promise<Response>;

function requester(context: ProviderRuntimeContext): Requester {
  return context.fetch?.fetch.bind(context.fetch) ?? fetch;
}

/**
 * The domain has rotated four times. When the current one stops answering at
 * all, the old alias's redirect names the new one, and the answer is kept for
 * the process. Only a dead connection is a reason to look: an HTTP error means
 * the site answered, and a cancelled play is not the site's fault.
 */
async function kaaFetch(
  context: ProviderRuntimeContext,
  path: string,
  init: { readonly method?: "GET" | "POST"; readonly body?: unknown },
): Promise<Response> {
  const attemptOnce = (base: string) =>
    requester(context)(`${base}${path}`, {
      method: init.method ?? "GET",
      headers: {
        accept: "application/json",
        referer: `${base}/`,
        origin: base,
        "user-agent": USER_AGENT,
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      // The domain rotates by redirecting a still-answering old host, not just
      // by going dark. Auto-following rewrites POST to GET and the API answers
      // 404, so the hop is read by hand and re-issued with the original verb.
      redirect: "manual",
      signal: directStreamFetchSignal(context.signal, KAA_FETCH_TIMEOUT_MS),
    });
  const attempt = async (base: string) => {
    const response = await attemptOnce(base);
    if (response.status < 300 || response.status >= 400) return response;
    const rotated = trustedKaaRotationTarget(response.headers.get("location") ?? "", base);
    if (!rotated) return response;
    void response.body?.cancel().catch(() => {});
    currentBase = rotated;
    return attemptOnce(rotated);
  };
  const activeBase = effectiveKaaBase();
  try {
    return await attempt(activeBase);
  } catch (error) {
    if (context.signal?.aborted) throw error;
    for (const candidate of effectiveKaaMirrors()) {
      if (candidate === activeBase) continue;
      try {
        const res = await attempt(candidate);
        currentBase = candidate;
        return res;
      } catch {
        if (context.signal?.aborted) throw error;
      }
    }
    const rotated = await discoverKaaBase(context);
    if (!rotated || rotated === activeBase) throw error;
    currentBase = rotated;
    return attempt(currentBase);
  }
}

/**
 * A redirect target worth adopting as the new base: https, shaped like every
 * rotation so far (`kaa.<tld>` / `kickass-anime.<tld>`), and not a loop back
 * onto the base that issued it. Old domains lapse and get bought, so the
 * shape check is the whole trust decision — following blindly would hand
 * whoever holds the name next every stream URL and header mpv receives.
 */
function trustedKaaRotationTarget(location: string, base: string): string | null {
  let target: URL;
  try {
    target = new URL(location, base);
  } catch {
    return null;
  }
  if (target.protocol !== "https:" || !KAA_HOST_PATTERN.test(target.hostname)) return null;
  try {
    return target.origin === new URL(base).origin ? null : target.origin;
  } catch {
    return null;
  }
}

/**
 * Where the alias points now, read from its redirect without following it.
 *
 * The alias is an old domain, and old domains lapse and get bought. Following
 * its redirect blindly would let whoever holds it next choose the API base —
 * and with it every stream URL and header this adapter hands to mpv. So the
 * one hop is read by hand and the target must be https and shaped like a
 * KickAssAnime domain (every rotation so far has been `kaa.<tld>` or
 * `kickass-anime.<tld>`), or the rotation is refused and the old error stands.
 */
export async function discoverKaaBase(context: ProviderRuntimeContext): Promise<string | null> {
  try {
    const response = await requester(context)(REDIRECTING_ALIAS, {
      headers: { "user-agent": USER_AGENT },
      redirect: "manual",
      signal: directStreamFetchSignal(context.signal, KAA_FETCH_TIMEOUT_MS),
    });
    void response.body?.cancel().catch(() => {});
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) return null;
    return trustedKaaRotationTarget(location, REDIRECTING_ALIAS);
  } catch {
    return null;
  }
}

const KAA_HOST_PATTERN = /^(?:www\.)?(?:kaa|kickass-?anime)\.[a-z]{2,6}$/;

function kaaHttpError(status: number, stage: "catalog" | "player"): ProviderHttpError {
  const label = stage === "player" ? "KickAssAnime player" : "KickAssAnime";
  const message =
    status === 401 || status === 403
      ? `KickAssAnime denied access (HTTP ${status}). Choose another anime provider.`
      : `${label} returned HTTP ${status}`;
  return providerHttpErrorForStatus({
    providerId: KICKASSANIME_PROVIDER_ID,
    stage,
    status,
    message,
  });
}

async function fetchJson(
  context: ProviderRuntimeContext,
  path: string,
  init: { readonly method?: "GET" | "POST"; readonly body?: unknown } = {},
): Promise<unknown> {
  const response = await kaaFetch(context, path, init);
  if (!response.ok) throw kaaHttpError(response.status, "catalog");
  return response.json();
}

/**
 * Which audio mpv will actually play, and under which name.
 *
 * A KickAssAnime master carries every dub as a rendition of one file — Frieren
 * ships nine, Japanese marked DEFAULT — so sub and dub can be the same URL. The
 * track is chosen by mpv's `--alang`, which follows the user's audio setting:
 * a dub asks for English, a sub takes the default. Reading the group is what
 * lets the source say "Dub" only when there is really an English track behind
 * it, rather than relabelling the Japanese one.
 */
export function selectKaaAudio(
  renditions: readonly HlsAudioRendition[],
  wanted: "sub" | "dub",
): {
  readonly presentation: "sub" | "dub";
  readonly language: string;
  readonly nativeLabel?: string;
} {
  const english = renditions.find((track) => /^en/i.test(track.language ?? ""));
  if (wanted === "dub" && english) {
    return {
      presentation: "dub",
      language: "en",
      ...(english.name ? { nativeLabel: english.name } : {}),
    };
  }
  // `--alang=orig` resolves to whichever track the manifest marks DEFAULT, so
  // that track is what a sub actually plays — not necessarily Japanese. When no
  // track is marked DEFAULT (e.g. Cowboy Bebop lists English before Japanese
  // with neither flagged), prefer the original Japanese track for sub.
  const fallback =
    renditions.find((track) => track.isDefault) ??
    renditions.find((track) => /^ja/i.test(track.language ?? "")) ??
    renditions[0];
  const language = normalizeIsoLanguageCode(fallback?.language) ?? "ja";
  return {
    presentation: "sub",
    language,
    ...(fallback?.name ? { nativeLabel: fallback.name } : {}),
  };
}

async function fetchPlayerPage(
  context: ProviderRuntimeContext,
  server: KaaServer,
): Promise<string> {
  const response = await requester(context)(server.src, {
    headers: { referer: `${currentBase}/`, "user-agent": USER_AGENT },
    signal: directStreamFetchSignal(context.signal, KAA_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw kaaHttpError(response.status, "player");
  return response.text();
}

/**
 * The show slug a title already carries. A stored provider-native id came from
 * KickAssAnime itself; a bare title id is only trusted when it has the site's
 * shape (`naruto-f3cf`), so an AniList id or another site's slug is never sent
 * as one.
 */
export function resolveKaaSlug(title: TitleIdentity): string | null {
  const native = title.externalIds?.providerNativeIds?.[KICKASSANIME_PROVIDER_ID]?.trim();
  if (native && /^[a-z0-9][a-z0-9-]*$/.test(native)) return native;
  const id = title.id?.trim();
  return id && KAA_SLUG_PATTERN.test(id) ? id : null;
}

const KAA_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*-[0-9a-f]{4}$/;

/** A title nobody lists must fail quickly, whatever the number of its other names. */
const MAX_TITLE_SEARCHES = 5;

const GENERIC_SUBTITLE_PART = /^(?:the\s+movie|movie|ova|ona|specials?|season\s+\d+|part\s+\d+)$/i;
const MOVIE_SUFFIX = /(?:\s*[:\-–—]\s*the\s+movie|\s+the\s+movie)$/i;
const TRAILING_YEAR = /\s*\((?:19|20)\d{2}\)\s*$/;

function compactTitleKey(value: string): string {
  return normalizeTitleKey(value).replace(/\s+/g, "");
}

function stripMovieQualifier(value: string): string {
  return value.trim().replace(TRAILING_YEAR, "").replace(MOVIE_SUFFIX, "").trim();
}

function parseKaaYear(value: number | string | undefined): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d{4}$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  }
  return undefined;
}

function rowNames(row: KaaSearchResult): readonly string[] {
  return [row.title, row.englishTitle].filter((name): name is string => Boolean(name));
}

function yearMatches(rowYear: number | undefined, queryYear: number | undefined): boolean {
  return queryYear === undefined || rowYear === undefined || rowYear === queryYear;
}

export function buildKaaSearchQueries(title: TitleIdentity): string[] {
  const normalizeQuery = (name: string) => name.replace(/[\u2018\u2019`]/g, "'").trim();
  const primary = normalizeQuery(title.title);
  const candidates: string[] = [];
  const push = (value: string | undefined) => {
    const trimmed = value?.trim();
    if (trimmed) candidates.push(trimmed);
  };

  push(primary);
  for (const alias of title.aliases ?? []) push(normalizeQuery(alias));

  const colonIdx = primary.indexOf(":");
  if (colonIdx !== -1) {
    const prefix = primary.slice(0, colonIdx).trim();
    const suffix = primary.slice(colonIdx + 1).trim();
    if (prefix.length >= 3) push(prefix);
    if (suffix.length >= 3 && !GENERIC_SUBTITLE_PART.test(suffix)) push(suffix);
  }

  for (const base of [primary, ...(title.aliases ?? []).map(normalizeQuery)]) {
    if (!/[A-Za-z0-9]-[A-Za-z0-9]/.test(base)) continue;
    const collapsed = base.replace(
      /([A-Za-z0-9])-([A-Za-z0-9])/g,
      (_match, left: string, right: string) => `${left}${right.toLowerCase()}`,
    );
    if (collapsed.length >= 3 && collapsed !== base) push(collapsed);
  }

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const query of candidates) {
    const key = query.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(query);
    if (unique.length >= MAX_TITLE_SEARCHES) break;
  }
  return unique;
}

/**
 * The one search row that is this title: same romaji or English name, and the
 * same year when both sides know it. The site exposes no AniList or MAL id to
 * match on, so anything short of exactly one such row is no match — a wrong
 * show played confidently is worse than falling through to the next provider.
 */
export function matchKaaShow(
  rows: readonly KaaSearchResult[],
  title: {
    readonly title: TitleIdentity["title"];
    readonly aliases?: TitleIdentity["aliases"];
    readonly year?: number | string;
  },
): string | null {
  const wantedRaw = [title.title, ...(title.aliases ?? [])];
  const wanted = new Set(wantedRaw.map(normalizeTitleKey).filter(Boolean));
  if (wanted.size === 0) return null;
  const queryYear = parseKaaYear(title.year);

  const hits = rows.filter((row) => {
    const names = rowNames(row).map(normalizeTitleKey);
    if (!names.some((name) => wanted.has(name))) return false;
    return yearMatches(row.year, queryYear);
  });
  if (hits.length > 1) return null;
  if (hits.length === 1) return hits[0]?.slug ?? null;

  // Fallback 1: collapse punctuation/space differences (e.g. "Mushi-Shi" vs "Mushishi").
  const wantedCompact = new Set(wantedRaw.map(compactTitleKey).filter((key) => key.length >= 4));
  if (wantedCompact.size > 0) {
    const compactHits = rows.filter((row) => {
      if (!yearMatches(row.year, queryYear)) return false;
      const names = rowNames(row).map(compactTitleKey);
      return names.some((name) => name.length >= 4 && wantedCompact.has(name));
    });
    if (compactHits.length > 1) return null;
    if (compactHits.length === 1) return compactHits[0]?.slug ?? null;
  }

  // Fallback 2: paired colon-split title matching both catalog names (e.g.
  // "Demon Slayer: Kimetsu no Yaiba" matching title="Kimetsu no Yaiba",
  // englishTitle="Demon Slayer") in the exact same year.
  if (queryYear !== undefined) {
    const colonParts = wantedRaw
      .map((raw) => {
        const idx = raw.indexOf(":");
        if (idx === -1) return null;
        const left = raw.slice(0, idx).trim();
        const right = raw.slice(idx + 1).trim();
        if (
          left.length < 4 ||
          right.length < 4 ||
          GENERIC_SUBTITLE_PART.test(left) ||
          GENERIC_SUBTITLE_PART.test(right)
        ) {
          return null;
        }
        return [normalizeTitleKey(left), normalizeTitleKey(right)] as const;
      })
      .filter((pair): pair is readonly [string, string] =>
        Boolean(pair && pair[0] && pair[1] && pair[0] !== pair[1]),
      );
    if (colonParts.length > 0) {
      const pairedHits = rows.filter((row) => {
        if (row.year !== queryYear) return false;
        const nameSet = new Set(rowNames(row).map(normalizeTitleKey));
        if (nameSet.size < 2) return false;
        return colonParts.some(([left, right]) => nameSet.has(left) && nameSet.has(right));
      });
      if (pairedHits.length > 1) return null;
      if (pairedHits.length === 1) return pairedHits[0]?.slug ?? null;
    }

    // Fallback 3: movie rows appending ": The Movie" or trailing year in the same year.
    const movieHits = rows.filter((row) => {
      if (row.type?.toLowerCase() !== "movie" || row.year !== queryYear) return false;
      return rowNames(row).some((name) => {
        const stripped = stripMovieQualifier(name);
        if (stripped === name) return false;
        const normalized = normalizeTitleKey(stripped);
        const compact = normalized.replace(/\s+/g, "");
        return (
          (normalized.length >= 4 && wanted.has(normalized)) ||
          (compact.length >= 4 && wantedCompact.has(compact))
        );
      });
    });
    if (movieHits.length === 1) return movieHits[0]?.slug ?? null;
  }

  return null;
}

/**
 * The show for a title found in another catalog — which is every title when
 * this provider is the fallback behind Miruro. Matched once by name, then
 * remembered against the AniList id so the next play asks nothing.
 */
async function locateKaaShow(
  title: TitleIdentity,
  context: ProviderRuntimeContext,
  events: ProviderTraceEvent[],
): Promise<string | null> {
  const own = resolveKaaSlug(title);
  if (own) return own;

  const anilistId = title.externalIds?.anilistId ?? title.anilistId;
  const bridgeKey = anilistId
    ? { providerId: KICKASSANIME_PROVIDER_ID, catalogKind: "anime" as const, catalogId: anilistId }
    : undefined;
  const remembered = bridgeKey ? context.titleBridge?.get(bridgeKey) : undefined;
  if (remembered && KAA_SLUG_PATTERN.test(remembered)) return remembered;

  // The site's search takes a name literally: a curly apostrophe finds nothing,
  // and some shows only surface under their romaji name.
  let slug: string | null = null;
  for (const query of buildKaaSearchQueries(title)) {
    const rows = parseKaaSearchResults(
      await fetchJson(context, "/api/fsearch", { method: "POST", body: { query, page: 1 } }),
    );
    slug = matchKaaShow(rows, title);
    if (slug) break;
  }
  if (!slug) return null;
  if (bridgeKey) context.titleBridge?.set({ ...bridgeKey, nativeId: slug });
  emitTraceEvent(events, context, {
    type: "source:success",
    providerId: KICKASSANIME_PROVIDER_ID,
    sourceId: `source:${KICKASSANIME_PROVIDER_ID}:title-match`,
    message: `Matched "${title.title}" to KickAssAnime ${slug} by name and year`,
    attributes: { slug },
  });
  return slug;
}

/**
 * The player's own origin, from which every stream header is derived. Each hop
 * wants a different one — the manifest a referer, segments and subtitles an
 * Origin — and deriving both from the player keeps them right if it moves host.
 */
export function kaaStreamHeaders(playerUrl: string): Record<string, string> {
  const origin = new URL(playerUrl).origin;
  return { referer: `${origin}/`, origin, "user-agent": USER_AGENT };
}

export const kickassanimeProviderModule: CoreProviderModule = {
  providerId: KICKASSANIME_PROVIDER_ID,
  manifest: kickassanimeManifest,

  async search(input, context) {
    const query = input.query.trim();
    if (!query) return null;
    const body = await fetchJson(context, "/api/fsearch", {
      method: "POST",
      body: { query, page: 1 },
    });
    // `{ result: [] }` is a search with no rows; any other shape is a failed
    // response, and `null` is how a failed search reads to the router.
    if (!isKaaSearchResponse(body)) return null;
    const results = parseKaaSearchResults(body);
    if (results.length === 0) return [];

    return results.map((result): ProviderSearchResult => {
      const posterUrl = result.posterKey
        ? `${currentBase}/image/poster/${result.posterKey}.webp`
        : undefined;
      return {
        id: result.slug,
        type: result.type === "movie" ? "movie" : "series",
        title: result.title,
        metadataSource: "KickAssAnime",
        posterPath: posterUrl ?? null,
        ...(posterUrl ? { artwork: { posterUrl, thumbnailUrl: posterUrl } } : {}),
        ...(result.year ? { year: String(result.year) } : {}),
        ...(result.episodeCount ? { episodeCount: result.episodeCount } : {}),
        ...(result.englishTitle ? { englishTitle: result.englishTitle } : {}),
        availableAudioModes: [
          ...(result.locales.includes(SUB_LOCALE) ? (["sub"] as const) : []),
          ...(result.locales.includes(DUB_LOCALE) ? (["dub"] as const) : []),
        ],
        externalIds: { providerNativeIds: { [KICKASSANIME_PROVIDER_ID]: result.slug } },
      };
    });
  },

  async listEpisodes(input, context) {
    const slug = await locateKaaShow(input.title, context, []);
    if (!slug) return null;
    const page = parseKaaEpisodePage(
      await fetchJson(context, `/api/show/${slug}/episodes?ep=1&lang=${SUB_LOCALE}`),
    );
    const numbers = kaaEpisodeNumbers(page);
    if (numbers.length === 0) return null;
    // Titles and stills come only with the first page's rows; later episodes
    // keep a plain label rather than costing one request per hundred.
    const details = new Map(page.episodes.map((row) => [row.number, row]));
    return numbers.map((episode): ProviderEpisodeOption => {
      const row = details.get(episode);
      const stillUrl = row?.thumbnailKey
        ? `${currentBase}/image/thumbnail/${row.thumbnailKey}.webp`
        : undefined;
      return {
        index: episode,
        label: `Episode ${episode}`,
        ...(row?.title ? { name: row.title } : {}),
        ...(stillUrl ? { artwork: { thumbnailUrl: stillUrl } } : {}),
        totalEpisodeCount: numbers.length,
        externalIds: { providerNativeIds: { [KICKASSANIME_PROVIDER_ID]: slug } },
      };
    });
  },

  async resolve(input, context) {
    const startedAt = context.now();
    const events: ProviderTraceEvent[] = [];
    const cachePolicy: CachePolicy = kickassanimeManifest.cachePolicy;
    const fail = (
      code: Parameters<typeof createExhaustedResult>[3]["code"],
      message: string,
      retryable = false,
    ) =>
      createExhaustedResult(
        input,
        context,
        KICKASSANIME_PROVIDER_ID,
        { code, message, retryable },
        { cachePolicy, events, startedAt },
      );

    const failRequest = (error: unknown, stage: string) => {
      if (context.signal?.aborted) return fail("cancelled", "KickAssAnime resolve cancelled");
      if (error instanceof ProviderHttpError)
        return fail(
          error.code,
          error.code === "blocked"
            ? error.message
            : `KickAssAnime ${stage} failed: ${describe(error)}`,
          error.retryable,
        );
      if (error instanceof SyntaxError)
        return fail("parse-failed", `KickAssAnime ${stage} returned invalid JSON`, false);
      if (error instanceof Error && error.name === "TimeoutError")
        return fail("timeout", `KickAssAnime ${stage} timed out`, true);
      return fail("network-error", `KickAssAnime ${stage} failed: ${describe(error)}`, true);
    };

    if (context.signal?.aborted) return fail("cancelled", "resolve cancelled");
    if (input.mediaKind !== "anime")
      return fail("unsupported-title", "KickAssAnime only supports anime");
    let slug: string | null;
    try {
      slug = await locateKaaShow(input.title, context, events);
    } catch (error) {
      return failRequest(error, "search");
    }
    if (!slug) {
      const year = input.title.year ? ` (${input.title.year})` : "";
      return fail(
        "not-found",
        `KickAssAnime has no show that is clearly "${input.title.title}"${year}`,
      );
    }

    const episode = selectProviderEpisodeNumber(input.episode);
    const audio = resolveAnimeAudioIntent(input.preferredAudioLanguage ?? "original");

    // Try the requested audio first, then the other one — announced, not silent.
    // The locale picks the episode listing, not the audio: a dub is often a
    // rendition of the same file. Asking the dub listing first still matters —
    // where the two differ, its episode slug is the one with an English track.
    // Only fetch the alternate locale when the first yields no verified stream,
    // so happy-path resolves never pay an extra round-trip.
    const attempts =
      audio.catalogMode === "dub" ? [DUB_LOCALE, SUB_LOCALE] : [SUB_LOCALE, DUB_LOCALE];
    const seenEpSlugs = new Set<string>();
    let foundAnyEpisode = false;
    let lastPlayerFailure: ProviderResolveResult | null = null;
    let lastGateFailure: ProviderResolveResult | null = null;
    let resolved: ProviderResolveResult | null = null;

    const findEpisodeSlugForLocale = async (locale: string): Promise<string | null> => {
      const first = parseKaaEpisodePage(
        await fetchJson(context, `/api/show/${slug}/episodes?ep=1&lang=${locale}`),
      );
      let hit = first.episodes.find((row) => row.number === episode);
      if (!hit) {
        const pageNumber = kaaPageForEpisode(first, episode);
        if (pageNumber) {
          const page = parseKaaEpisodePage(
            await fetchJson(
              context,
              `/api/show/${slug}/episodes?page=${pageNumber}&lang=${locale}`,
            ),
          );
          hit = page.episodes.find((row) => row.number === episode);
        } else if (first.pages.length === 0) {
          const fallbackPath =
            episode === 1
              ? `/api/show/${slug}/episodes?page=1&lang=${locale}`
              : `/api/show/${slug}/episodes?ep=${episode}&lang=${locale}`;
          const fallbackPage = parseKaaEpisodePage(await fetchJson(context, fallbackPath));
          hit = fallbackPage.episodes.find((row) => row.number === episode);
        }
      }
      return hit?.slug ?? null;
    };

    for (const locale of attempts) {
      if (context.signal?.aborted) return fail("cancelled", "KickAssAnime resolve cancelled");
      let epSlug: string | null;
      try {
        epSlug = await findEpisodeSlugForLocale(locale);
      } catch (error) {
        if (
          context.signal?.aborted ||
          (error instanceof ProviderHttpError &&
            (error.code === "blocked" || error.code === "rate-limited")) ||
          !foundAnyEpisode
        ) {
          return failRequest(error, "episode list");
        }
        continue;
      }
      if (!epSlug) continue;
      foundAnyEpisode = true;
      if (seenEpSlugs.has(epSlug)) continue;
      seenEpSlugs.add(epSlug);

      let servers: KaaServer[];
      try {
        servers = parseKaaServers(
          await fetchJson(context, `/api/show/${slug}/episode/ep-${episode}-${epSlug}`),
        );
      } catch (error) {
        if (
          context.signal?.aborted ||
          (error instanceof ProviderHttpError &&
            (error.code === "blocked" || error.code === "rate-limited"))
        ) {
          return failRequest(error, "player");
        }
        lastPlayerFailure = failRequest(error, "player");
        continue;
      }

      for (const candidateServer of servers.filter(isPlayableServer)) {
        if (context.signal?.aborted) return fail("cancelled", "KickAssAnime resolve cancelled");
        let player: ReturnType<typeof parseKaaPlayerPage>;
        try {
          player = parseKaaPlayerPage(await fetchPlayerPage(context, candidateServer));
        } catch (error) {
          if (
            context.signal?.aborted ||
            (error instanceof ProviderHttpError &&
              (error.code === "blocked" || error.code === "rate-limited"))
          ) {
            return failRequest(error, "player");
          }
          lastPlayerFailure = failRequest(error, "player");
          continue;
        }
        if (!player) continue;

        const server = candidateServer;
        const headers = kaaStreamHeaders(server.src);
        const master = await readPlaybackMaster(
          context,
          player.manifest,
          headers,
          KAA_FETCH_TIMEOUT_MS,
        );
        context.signal?.throwIfAborted();
        const renditions = master ? parseHlsMasterAudioRenditions(master) : [];
        const selected = selectKaaAudio(renditions, audio.catalogMode);
        const presentation = selected.presentation;
        const sourceId = `source:${KICKASSANIME_PROVIDER_ID}:${server.name.toLowerCase()}:${presentation}`;
        const maxHeight = master ? parseHlsMasterMaxHeight(master) : undefined;
        const dynamicRange = master ? detectHlsMasterDynamicRange(master) : undefined;
        const stream: StreamCandidate = {
          id: createStreamId(KICKASSANIME_PROVIDER_ID, [
            slug,
            episode,
            presentation,
            player.manifest,
          ]),
          providerId: KICKASSANIME_PROVIDER_ID,
          sourceId,
          url: player.manifest,
          protocol: "hls",
          container: "m3u8",
          headers,
          // The master is a ladder mpv picks from, and its variant playlists are
          // video-only — the audio lives in the rendition group, so splitting the
          // ladder into per-quality URLs would hand mpv silent video. Keep the
          // whole master URL while reporting the ladder's true top resolution for
          // cross-provider quality ranking.
          qualityLabel: maxHeight ? `${maxHeight}p` : "auto",
          qualityRank: maxHeight ?? 0,
          dynamicRange,
          presentation,
          audioLanguages: [selected.language],
          ...(selected.nativeLabel
            ? {
                languageEvidence: [
                  {
                    role: "audio" as const,
                    normalizedLanguage: selected.language,
                    nativeLabel: selected.nativeLabel,
                  },
                ],
              }
            : {}),
          flavorLabel: presentation === "dub" ? "Dub" : "Sub",
          serverName: server.name,
          ...(player.subtitles.length > 0 ? { subtitleDelivery: "external" as const } : {}),
          confidence: 0.85,
          cachePolicy,
        };

        // The guarded subtitle downloader scopes the player Origin to the caption CDN.
        const subtitles: SubtitleCandidate[] = player.subtitles.map((track) => ({
          id: `subtitle:${KICKASSANIME_PROVIDER_ID}:${Bun.hash(track.src).toString(36)}`,
          providerId: KICKASSANIME_PROVIDER_ID,
          sourceId,
          url: track.src,
          language: normalizeIsoLanguageCode(track.language) ?? track.language,
          label: track.name,
          format: inferSubtitleFormat(track.src),
          source: "provider",
          confidence: 0.85,
          cachePolicy: { ...cachePolicy, ttlClass: "subtitle-list" },
        }));

        const selection = selectReadyStream([stream], {
          startupPriority: input.startupPriority,
          qualityPreference: input.qualityPreference,
          preferredStreamId: input.preferredStreamId,
          preferredSourceId: input.preferredSourceId,
          favoriteSourceNames: input.favoriteSourceNames,
        });

        // Resolve gate: KickAssAnime ships one master URL per server, and a
        // master that downloads still proves nothing about its media playlists,
        // so each candidate is probed with its own headers before shipping.
        const verdict = await verifyCandidateStream({
          stream: selection.selected,
          context,
          signal: context.signal,
        });
        if (context.signal?.aborted) {
          return fail("cancelled", "KickassAnime resolve-gate probe was cancelled");
        }
        if (!verdict.accepted) {
          lastGateFailure = fail(
            "not-found",
            `KickAssAnime selected stream is unreachable (${verdict.reason})`,
            true,
          );
          continue;
        }

        // The rendition group is the whole audio story: sub is the DEFAULT track,
        // dub exists only when an English rendition does. Emitting the modes is
        // what makes the panel's Sub/Dub rows selectable for this provider.
        const availableModes: ("sub" | "dub")[] = ["sub"];
        if (renditions.some((track) => /^en/i.test(track.language ?? ""))) {
          availableModes.push("dub");
        }
        emitTraceEvent(events, context, {
          type: "inventory:audio-modes",
          providerId: KICKASSANIME_PROVIDER_ID,
          message: `KickAssAnime episode exposes ${availableModes.join(" and ")} audio modes`,
          attributes: { modes: availableModes.join(",") },
        });
        if (presentation !== audio.catalogMode) {
          emitTraceEvent(events, context, {
            type: "audio:fallback",
            providerId: KICKASSANIME_PROVIDER_ID,
            message: `KickAssAnime has no ${audio.catalogMode} for episode ${episode}; playing ${presentation}`,
          });
        }

        const sources: ProviderSourceCandidate[] = [
          createSourceCandidateFromStream({
            providerId: KICKASSANIME_PROVIDER_ID,
            stream,
            label: `${server.name} · ${formatAnimeSourceDetail({
              audio: presentation,
              subtitleMode: subtitles.length > 0 ? "soft" : "unknown",
            })}`,
            selected: true,
            cachePolicy,
          }),
        ];
        const variants: ProviderVariantCandidate[] = [
          createVariantCandidateFromStream({
            providerId: KICKASSANIME_PROVIDER_ID,
            stream,
            subtitles,
          }),
        ];

        resolved = {
          status: "resolved",
          providerId: KICKASSANIME_PROVIDER_ID,
          selectedStreamId: selection.selected.id,
          selectionDecision: selection.decision,
          streamReachabilityVerified: verdict.verified || undefined,
          sources,
          streams: [stream],
          variants,
          subtitles,
          failures: [],
          release: input.episode?.release,
          artwork: input.episode?.artwork,
          externalIds: {
            anilistId: input.title.externalIds?.anilistId ?? input.title.anilistId,
            providerNativeIds: { [KICKASSANIME_PROVIDER_ID]: slug },
          },
          cachePolicy,
          trace: createResolveTrace({
            title: input.title,
            episode: input.episode,
            providerId: KICKASSANIME_PROVIDER_ID,
            streamId: selection.selected.id,
            cacheHit: false,
            runtime: "direct-http",
            startedAt,
            endedAt: context.now(),
            events,
          }),
        };
        break;
      }
      if (resolved) break;
    }

    if (resolved) return resolved;
    if (!foundAnyEpisode) {
      return fail("not-found", `KickAssAnime has no episode ${episode} for ${slug}`);
    }
    if (lastGateFailure) return lastGateFailure;
    if (lastPlayerFailure) return lastPlayerFailure;
    return fail("not-found", `KickAssAnime offered no playable server for ${slug} ${episode}`);
  },
};

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Test-only: the domain cache is process-wide. */
export const __testing = {
  reset(): void {
    currentBase = PRIMARY_BASE;
  },
};
