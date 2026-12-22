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
  type HlsAudioRendition,
} from "../shared/hls-ladder";
import { getEffectiveProviderMirrors } from "../shared/hotfix-runtime";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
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

/** The only server whose stream played end to end; see the manifest notes. */
const PLAYABLE_SERVERS = new Set(["VidStreaming", "CatStream"]);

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

async function fetchMasterPlaylist(
  context: ProviderRuntimeContext,
  url: string,
  headers: Record<string, string>,
): Promise<string | null> {
  try {
    const response = await requester(context)(url, {
      headers,
      signal: directStreamFetchSignal(context.signal, KAA_FETCH_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = await response.text();
    // A 204 or an HTML error page is not a readable manifest.
    return body.includes("#EXTM3U") ? body : null;
  } catch (error) {
    // An abort is not an unreadable manifest — swallowing it lets the gate
    // probe an already-dead signal and ship a stream on a cancelled resolve.
    if (context.signal?.aborted) throw error;
    // A master this adapter cannot read is not yet a dead stream: the resolve
    // gate decides that, and only the audio naming is lost when it passes.
    // Returning null — not throwing — keeps those distinct.
    return null;
  }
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
const MAX_TITLE_SEARCHES = 3;

function titleKey(value: string): string {
  return (
    value
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      // "Journey's" and "Journeys" are one word; other punctuation separates words.
      .replace(/['\u2019`]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
  );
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
  const wanted = new Set([title.title, ...(title.aliases ?? [])].map(titleKey).filter(Boolean));
  if (wanted.size === 0) return null;
  const hits = rows.filter((row) => {
    const names = [row.title, row.englishTitle].flatMap((name) => (name ? [titleKey(name)] : []));
    if (!names.some((name) => wanted.has(name))) return false;
    return (
      title.year === undefined || row.year === undefined || String(row.year) === String(title.year)
    );
  });
  return hits.length === 1 ? (hits[0]?.slug ?? null) : null;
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
  const queries = [title.title, ...(title.aliases ?? [])].map((name) =>
    name.replace(/[\u2018\u2019`]/g, "'").trim(),
  );
  let slug: string | null = null;
  for (const query of [...new Set(queries)].filter(Boolean).slice(0, MAX_TITLE_SEARCHES)) {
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
    const attempts =
      audio.catalogMode === "dub" ? [DUB_LOCALE, SUB_LOCALE] : [SUB_LOCALE, DUB_LOCALE];
    let located: { locale: string; epSlug: string } | null = null;
    try {
      for (const locale of attempts) {
        const first = parseKaaEpisodePage(
          await fetchJson(context, `/api/show/${slug}/episodes?ep=1&lang=${locale}`),
        );
        const pageNumber = kaaPageForEpisode(first, episode);
        if (!pageNumber) continue;
        const page =
          pageNumber === 1
            ? first
            : parseKaaEpisodePage(
                await fetchJson(
                  context,
                  `/api/show/${slug}/episodes?page=${pageNumber}&lang=${locale}`,
                ),
              );
        const hit = page.episodes.find((row) => row.number === episode);
        if (hit) {
          located = { locale, epSlug: hit.slug };
          break;
        }
      }
    } catch (error) {
      return failRequest(error, "episode list");
    }
    if (!located) return fail("not-found", `KickAssAnime has no episode ${episode} for ${slug}`);

    let server: KaaServer | undefined;
    let player: ReturnType<typeof parseKaaPlayerPage> = null;
    try {
      const servers = parseKaaServers(
        await fetchJson(context, `/api/show/${slug}/episode/ep-${episode}-${located.epSlug}`),
      );
      server = servers.find((candidate) => PLAYABLE_SERVERS.has(candidate.name));
      if (server) player = parseKaaPlayerPage(await fetchPlayerPage(context, server));
    } catch (error) {
      return failRequest(error, "player");
    }
    if (!server || !player) {
      return fail("not-found", `KickAssAnime offered no playable server for ${slug} ${episode}`);
    }

    const headers = kaaStreamHeaders(server.src);
    const master = await fetchMasterPlaylist(context, player.manifest, headers);
    if (master === null) {
      // The adapter could not read the manifest but would still ship that URL —
      // mpv retries the identical request. A definitive gate refusal is proof
      // the manifest host is dead; a timeout or non-definitive answer is not,
      // which keeps the old "mpv fetches it again" leniency.
      const verdict = await verifyCandidateStream({
        stream: { url: player.manifest, headers },
        context,
        signal: context.signal,
      });
      if (!verdict.accepted) {
        // Retryable on purpose, unlike the sibling not-founds above: a re-resolve
        // re-fetches the player page and mints a fresh signed manifest URL, so a
        // refusal caused by a stale signature genuinely can succeed next try.
        return fail("not-found", `KickAssAnime manifest is unreachable (${verdict.reason})`, true);
      }
    }
    const renditions = master ? parseHlsMasterAudioRenditions(master) : [];
    const selected = selectKaaAudio(renditions, audio.catalogMode);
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
    const presentation = selected.presentation;
    if (presentation !== audio.catalogMode) {
      emitTraceEvent(events, context, {
        type: "audio:fallback",
        providerId: KICKASSANIME_PROVIDER_ID,
        message: `KickAssAnime has no ${audio.catalogMode} for episode ${episode}; playing ${presentation}`,
      });
    }
    const sourceId = `source:${KICKASSANIME_PROVIDER_ID}:${server.name.toLowerCase()}:${presentation}`;
    const maxHeight = master ? parseHlsMasterMaxHeight(master) : undefined;
    const dynamicRange = master ? detectHlsMasterDynamicRange(master) : undefined;
    const stream: StreamCandidate = {
      id: createStreamId(KICKASSANIME_PROVIDER_ID, [slug, episode, presentation, player.manifest]),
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

    // Resolve gate: KickAssAnime ships exactly one stream — the master URL —
    // and a master that downloads still proves nothing about its media
    // playlists, so the shipped stream is probed with its own headers either
    // way. A definitive refusal is retryable: a re-resolve re-fetches the
    // player page and mints a fresh signed manifest URL. A non-definitive
    // answer (timeout, 5xx) passes, since mpv retries the identical request.
    const verdict = await verifyCandidateStream({
      stream: selection.selected,
      context,
      signal: context.signal,
    });
    if (context.signal?.aborted) {
      return fail("cancelled", "KickassAnime resolve-gate probe was cancelled");
    }
    if (!verdict.accepted) {
      return fail(
        "not-found",
        `KickassAnime selected stream is unreachable (${verdict.reason})`,
        true,
      );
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
      createVariantCandidateFromStream({ providerId: KICKASSANIME_PROVIDER_ID, stream, subtitles }),
    ];

    const resolved: ProviderResolveResult = {
      status: "resolved",
      providerId: KICKASSANIME_PROVIDER_ID,
      selectedStreamId: selection.selected.id,
      selectionDecision: selection.decision,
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
    return resolved;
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
