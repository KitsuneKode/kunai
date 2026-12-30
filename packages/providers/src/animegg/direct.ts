/**
 * AnimeGG — the anime lane's independent second source.
 *
 * Its value is what it does not share with Miruro. Miruro reaches AnimeGG too,
 * as its `moo` server, but only through `miruro.bz`, so it goes dark when Miruro
 * does. This adapter has its own catalog, its own site and its own CDN, and
 * needs neither AniList nor AniDB — both of which were down on 2026-09-11.
 *
 * Four plain HTML documents, no JavaScript step and no crypto. Parsing lives in
 * `site.ts`; this file is the runtime contract around it.
 */
import { createResolveTrace, type CoreProviderModule } from "@kunai/core";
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
  TitleIdentity,
} from "@kunai/types";
import { ProviderHttpError, providerHttpErrorForStatus } from "@kunai/types";

import { resolveAnimeAudioIntent } from "../shared/anime-audio-intent";
import {
  animeQualityFields,
  formatAnimeSourceArchetype,
  formatAnimeSourceDetail,
} from "../shared/anime-source-presentation";
import { directStreamFetchSignal } from "../shared/direct-stream-source";
import { ProviderHostsRetiredError } from "../shared/hotfix-runtime";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
import { matchProviderCatalogTitle, normalizeTitleKey } from "../shared/provider-title-match";
import { dropRefusedStreams, selectVerifiedStream } from "../shared/resolve-gate";
import { createExhaustedResult, emitTraceEvent } from "../shared/resolve-helpers";
import {
  createSourceCandidateFromStream,
  createStreamId,
  createVariantCandidateFromStream,
} from "../shared/source-inventory";
import { selectReadyStream } from "../shared/startup-selection";
import { isTimeoutError, sleepAbortable } from "../shared/timeout-signal";
import { CHROME_124_USER_AGENT } from "../shared/user-agent";
import { animeggManifest, ANIMEGG_PROVIDER_ID } from "./manifest";
import {
  animeggEmbedPath,
  animeggEpisodePath,
  animeggSearchPath,
  animeggSeriesPath,
  animeggStreamUrl,
  effectiveAnimeggBaseUrls,
  parseAnimeggEmbedSources,
  parseAnimeggEpisodeNumbers,
  parseAnimeggEpisodePath,
  parseAnimeggEpisodeTabs,
  parseAnimeggSearchResults,
  type AnimeggEpisodeTab,
  type AnimeggSearchResult,
} from "./site";

export { ANIMEGG_PROVIDER_ID };

const ANIMEGG_FETCH_TIMEOUT_MS = 12_000;
const ANIMEGG_TRANSIENT_RETRY_DELAYS_MS = [350, 900] as const;
const ANIMEGG_MAX_RETRY_AFTER_MS = 3_000;
const ANIMEGG_MIN_RETRY_BUDGET_MS = 1_500;
const ANIMEGG_REDIRECT_MAX_HOPS = 4;
const ANIMEGG_REDIRECT_TIMEOUT_MS = 6_000;
const USER_AGENT = CHROME_124_USER_AGENT;

let animeggRetrySleepImpl: (ms: number, signal?: AbortSignal) => Promise<void> = sleepAbortable;

/** Test seam: replace retry backoff sleep (pass null to restore default). */
export function setAnimeggRetrySleepForTest(sleep: typeof animeggRetrySleepImpl | null): void {
  animeggRetrySleepImpl = sleep ?? sleepAbortable;
}

/**
 * Parse a `Retry-After` header (delta-seconds or HTTP-date) into milliseconds.
 * Returns `null` when absent or unparseable so callers can fall back to their
 * default retry schedule while still distinguishing an explicit `Retry-After: 0`.
 */
export function parseAnimeggRetryAfterMs(
  value: string | null,
  nowMs: number = Date.now(),
): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const deltaSeconds = Number(trimmed);
  if (Number.isFinite(deltaSeconds) && deltaSeconds >= 0) {
    return Math.floor(deltaSeconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(dateMs - nowMs, 0);
  }
  return null;
}

function isTransientGatewayStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

function buildAnimeggCandidateUrls(url: string): string[] {
  const parsed = new URL(url);
  let mirrors: readonly string[];
  try {
    mirrors = effectiveAnimeggBaseUrls();
  } catch {
    return [url];
  }
  const urls: string[] = [];
  const seen = new Set<string>();
  const add = (candidate: string) => {
    if (!seen.has(candidate)) {
      seen.add(candidate);
      urls.push(candidate);
    }
  };
  const matchesMirror = mirrors.some((mirror) => {
    try {
      return new URL(mirror).origin === parsed.origin;
    } catch {
      return false;
    }
  });
  if (!matchesMirror) return [url];
  add(parsed.href);
  for (const mirror of mirrors) {
    const mirrorUrl = new URL(mirror);
    add(new URL(`${parsed.pathname}${parsed.search}${parsed.hash}`, mirrorUrl.origin).toString());
  }
  return urls.length > 0 ? urls : [url];
}

function isAnimeggPlayUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      (parsed.hostname === "www.animegg.org" || parsed.hostname === "animegg.org") &&
      parsed.pathname.startsWith("/play/")
    );
  } catch {
    return false;
  }
}

/**
 * Follow AnimeGG's `/play/` redirect chain once so mpv opens the final
 * `vidcache` URL directly instead of repeating the same 3-hop chain and extra
 * TLS handshakes on startup (measured 2026-12-25: ~4-5 s faster first frame).
 *
 * Uses `HEAD` with `redirect: "manual"` and stops as soon as a hop is not a
 * 3xx redirect, leaving the actual reachability check on the final host to
 * `selectVerifiedStream`. Falls back to the original URL on any error or
 * non-https target.
 */
async function resolveAnimeggStreamRedirect(
  stream: StreamCandidate,
  context: ProviderRuntimeContext,
): Promise<StreamCandidate> {
  if (!stream.url || !isAnimeggPlayUrl(stream.url)) return stream;
  const requester =
    (context.fetch?.probeFetch ?? context.fetch?.fetch)?.bind(context.fetch) ?? fetch;
  let current: string = stream.url;
  let redirected = false;

  for (let hop = 0; hop < ANIMEGG_REDIRECT_MAX_HOPS; hop += 1) {
    if (context.signal?.aborted) return stream;
    try {
      const response = await requester(current, {
        method: "HEAD",
        headers: stream.headers,
        redirect: "manual",
        signal: directStreamFetchSignal(context.signal, ANIMEGG_REDIRECT_TIMEOUT_MS),
      });
      if (response.status < 300 || response.status >= 400) break;
      const location = response.headers.get("location")?.trim();
      if (!location) break;
      const next = new URL(location, current);
      if (next.protocol !== "https:") break;
      current = next.toString();
      redirected = true;
      // The gate will issue the HEAD itself. Do not spend a second round
      // trip on a terminal VidCache file before handing it to the gate.
      if (/^(?:[a-z0-9-]+\.)?vidcache\.net$/i.test(next.hostname) && /\.mp4$/i.test(next.pathname))
        break;
    } catch {
      break;
    }
  }

  return redirected ? { ...stream, url: current } : stream;
}

/**
 * The site needs no referer and no cookie, on any of its four documents or on
 * the stream itself (verified 2026-09-11). Sending only what is required keeps
 * the mpv handoff identical to what was tested.
 */
function requestHeaders() {
  return {
    accept: "text/html,application/xhtml+xml",
    "accept-language": "en-US,en;q=0.9",
    "user-agent": USER_AGENT,
  };
}

async function fetchPage(
  url: string,
  context: ProviderRuntimeContext,
  signal?: AbortSignal,
): Promise<{ html: string; url: string }> {
  const requester = context.fetch?.fetch.bind(context.fetch) ?? fetch;
  const callerSignal = signal ?? context.signal;
  const candidates = buildAnimeggCandidateUrls(url);
  const maxAttempts = Math.min(
    Math.max(candidates.length, 1 + ANIMEGG_TRANSIENT_RETRY_DELAYS_MS.length),
    4,
  );
  const deadlineMs = Date.now() + ANIMEGG_FETCH_TIMEOUT_MS;
  const skippedUrls = new Set<string>();
  let lastError: unknown;
  let roundSleeps = 0;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    callerSignal?.throwIfAborted();
    const candidateUrl = candidates[attempt % candidates.length];
    if (!candidateUrl || skippedUrls.has(candidateUrl)) {
      if (skippedUrls.size >= candidates.length) break;
      continue;
    }
    const remainingMs = deadlineMs - Date.now();
    if (attempt > 0 && remainingMs < ANIMEGG_MIN_RETRY_BUDGET_MS) break;

    const perAttemptTimeoutMs = Math.max(1, Math.min(ANIMEGG_FETCH_TIMEOUT_MS, remainingMs));
    let response: Response;
    try {
      response = await requester(candidateUrl, {
        headers: requestHeaders(),
        signal: directStreamFetchSignal(callerSignal, perAttemptTimeoutMs),
      });
    } catch (error) {
      lastError = error;
      if (callerSignal?.aborted) throw error;
      const canFailOverMirror = candidates.length > 1 && attempt + 1 < maxAttempts;
      if (!canFailOverMirror) throw error;
      continue;
    }

    if (response.ok) {
      const served = new URL(response.url || candidateUrl);
      // Only a configured mirror can become the base of later requests.
      if (
        served.username ||
        served.password ||
        !candidates.some((candidate) => new URL(candidate).origin === served.origin)
      ) {
        await response.body?.cancel().catch(() => undefined);
        throw new ProviderHttpError({
          providerId: ANIMEGG_PROVIDER_ID,
          stage: "page",
          code: "blocked",
          message: "AnimeGG returned a page outside its configured mirrors",
          retryable: false,
        });
      }
      return { html: await response.text(), url: served.href };
    }

    const retryAfterMs = parseAnimeggRetryAfterMs(response.headers.get("retry-after"));
    await response.body?.cancel().catch(() => undefined);
    // Carry the status: a 404 on a catalog miss must read as definitive
    // (not-found, non-retryable), not a retryable network-error that degrades
    // provider health and re-runs the whole resolve.
    const httpError = providerHttpErrorForStatus({
      status: response.status,
      message: `AnimeGG returned HTTP ${response.status}`,
      providerId: "animegg",
      stage: "fetch",
    });
    lastError = httpError;

    if (!isTransientGatewayStatus(response.status)) throw httpError;

    // Never shorten a server Retry-After into an earlier retry against the
    // same host. If another configured mirror exists, skip only this host.
    if (retryAfterMs !== null && retryAfterMs > ANIMEGG_MAX_RETRY_AFTER_MS) {
      skippedUrls.add(candidateUrl);
      if (skippedUrls.size >= candidates.length) throw httpError;
      continue;
    }

    if (attempt + 1 >= maxAttempts) throw httpError;

    const nextCandidate = candidates[(attempt + 1) % candidates.length];
    const switchingMirror =
      candidates.length > 1 &&
      nextCandidate !== undefined &&
      nextCandidate !== candidateUrl &&
      !skippedUrls.has(nextCandidate) &&
      attempt + 1 < candidates.length;

    if (switchingMirror && retryAfterMs !== null && retryAfterMs > 0) {
      // Do not loop back to a throttled mirror early during this request.
      skippedUrls.add(candidateUrl);
    }

    if (!switchingMirror) {
      const scheduledDelay =
        ANIMEGG_TRANSIENT_RETRY_DELAYS_MS[roundSleeps] ??
        ANIMEGG_TRANSIENT_RETRY_DELAYS_MS[ANIMEGG_TRANSIENT_RETRY_DELAYS_MS.length - 1] ??
        350;
      roundSleeps += 1;
      const delayMs =
        retryAfterMs !== null ? Math.max(retryAfterMs, scheduledDelay) : scheduledDelay;
      const budgetAfterSleepMs = deadlineMs - Date.now() - delayMs;
      if (budgetAfterSleepMs < ANIMEGG_MIN_RETRY_BUDGET_MS) throw httpError;
      await animeggRetrySleepImpl(delayMs, callerSignal);
      callerSignal?.throwIfAborted();
    }
  }

  throw lastError;
}

/**
 * The AnimeGG slug a title already carries, from the provider-native id its own
 * search stored or an explicitly namespaced id. A bare slug could come
 * from another catalog, so locateAnimeggShow still matches it by name.
 */
export function resolveAnimeggSlug(title: TitleIdentity): string | null {
  const native =
    title.externalIds?.providerNativeIds?.[ANIMEGG_PROVIDER_ID]?.trim() ??
    /^animegg:([a-z0-9][a-z0-9-]*)$/.exec(title.id)?.[1];
  if (!native) return null;
  return /^[a-z0-9][a-z0-9-]*$/.test(native) ? native : null;
}

async function fetchText(url: string, context: ProviderRuntimeContext): Promise<string> {
  return (await fetchPage(url, context)).html;
}

const FOREIGN_LANGUAGE_DUB_SLUG_SUFFIX =
  /-(?:korean|chinese|mandarin|cantonese|spanish|french|german|italian|portuguese|russian|hindi|arabic|thai|vietnamese|indonesian|polish|turkish)-dub$/i;

const FOREIGN_LANGUAGE_DUB_QUERY =
  /\b(?:korean|chinese|mandarin|cantonese|spanish|french|german|italian|portuguese|russian|hindi|arabic|thai|vietnamese|indonesian|polish|turkish)\s+dub\b/i;

function exactTitleMatches(
  rows: readonly AnimeggSearchResult[],
  query: { readonly title: string; readonly altNames: readonly string[] },
): AnimeggSearchResult[] {
  const wanted = new Set([query.title, ...query.altNames].map(normalizeTitleKey).filter(Boolean));
  if (wanted.size === 0) return [];
  return rows.filter((row) =>
    [row.title, ...row.altNames].map(normalizeTitleKey).some((key) => wanted.has(key)),
  );
}

/**
 * Exact AnimeGG catalog match with one narrow disambiguation: when a show's
 * original entry and an explicit foreign-language dub duplicate share the exact
 * same alt title (e.g. `ore-dake-level-up-na-ken` alongside
 * `ore-dake-level-up-na-ken-korean-dub`), choose the single base entry unless
 * the query itself asked for that foreign-language dub.
 */
export function matchAnimeggCatalogTitle(
  rows: readonly AnimeggSearchResult[],
  query: { readonly title: string; readonly altNames: readonly string[] },
): AnimeggSearchResult | null {
  const unique = matchProviderCatalogTitle(rows, query);
  if (unique) return unique;

  const hits = exactTitleMatches(rows, query);
  if (hits.length < 2) return null;

  const wantsForeignDub = [query.title, ...query.altNames].some((name) =>
    FOREIGN_LANGUAGE_DUB_QUERY.test(normalizeTitleKey(name)),
  );
  if (wantsForeignDub) return null;

  const baseRows = hits.filter((row) => !FOREIGN_LANGUAGE_DUB_SLUG_SUFFIX.test(row.slug));
  const dubRows = hits.filter((row) => FOREIGN_LANGUAGE_DUB_SLUG_SUFFIX.test(row.slug));
  if (baseRows.length !== 1 || dubRows.length === 0) return null;

  const base = baseRows[0];
  if (!base) return null;
  const allDuplicatesOfBase = dubRows.every((row) => {
    if (!row.slug.startsWith(`${base.slug}-`)) return false;
    const suffix = row.slug.slice(base.slug.length);
    return FOREIGN_LANGUAGE_DUB_SLUG_SUFFIX.exec(suffix)?.index === 0;
  });
  return allDuplicatesOfBase ? base : null;
}

export /**
 * The show for a title found in any catalog. AnimeGG is a fallback, so the
 * titles reaching it usually came from Miruro or AniList and carry no slug;
 * without this the provider could only ever play what its own search found.
 *
 * The search page is the only name index the site has, and it exposes no year,
 * so the match is on name alone and must be unique — including the alt titles
 * both sides list, which is what connects "Sousou no Frieren" to
 * "Frieren: Beyond Journey's End". The answer is remembered against the AniList
 * id so later episodes cost nothing.
 */
async function locateAnimeggShow(
  title: TitleIdentity,
  context: ProviderRuntimeContext,
  events?: ProviderTraceEvent[],
): Promise<string | null> {
  const own = resolveAnimeggSlug(title);
  if (own) return own;

  const anilistId = title.externalIds?.anilistId ?? title.anilistId;
  const bridgeKey = anilistId
    ? { providerId: ANIMEGG_PROVIDER_ID, catalogKind: "anime" as const, catalogId: anilistId }
    : undefined;
  const remembered = bridgeKey ? context.titleBridge?.get(bridgeKey) : undefined;
  if (remembered) return remembered;

  const query = title.title.trim();
  if (!query) return null;
  const aliases = [...new Set((title.aliases ?? []).map((name) => name.trim()))].filter(
    (name) => name && name.toLowerCase() !== query.toLowerCase(),
  );
  const rows = parseAnimeggSearchResults(await fetchText(animeggSearchPath(query), context));
  const matchQuery = { title: query, altNames: aliases };
  let match = matchAnimeggCatalogTitle(rows, matchQuery);
  // Retry one alternate spelling only when the primary query produced no exact
  // candidate (never to break a genuine multi-row ambiguity). Prefer a Latin
  // alias over CJK script because AnimeGG indexes romaji/English spellings.
  if (!match && exactTitleMatches(rows, matchQuery).length === 0 && aliases.length > 0) {
    context.signal?.throwIfAborted();
    const fallbackAlias = aliases.find((name) => /[a-z0-9]/i.test(name)) ?? aliases[0];
    if (fallbackAlias) {
      const aliasRows = parseAnimeggSearchResults(
        await fetchText(animeggSearchPath(fallbackAlias), context),
      );
      match = matchAnimeggCatalogTitle(aliasRows, matchQuery);
    }
  }
  if (!match) return null;

  if (bridgeKey) context.titleBridge?.set({ ...bridgeKey, nativeId: match.slug });
  if (events) {
    emitTraceEvent(events, context, {
      type: "source:success",
      providerId: ANIMEGG_PROVIDER_ID,
      sourceId: `source:${ANIMEGG_PROVIDER_ID}:title-match`,
      message: `Matched "${title.title}" to AnimeGG ${match.slug} by name`,
      attributes: { slug: match.slug },
    });
  }
  return match.slug;
}

/**
 * Pick the tab for the requested audio, and say when it had to fall back.
 * Returning the fallback silently would play Japanese audio to someone who asked
 * for a dub and leave nothing in the trace to explain it.
 */
export function selectAnimeggTab(
  tabs: readonly AnimeggEpisodeTab[],
  wanted: "sub" | "dub",
): { readonly tab: AnimeggEpisodeTab; readonly fellBack: boolean } | null {
  const version = wanted === "dub" ? "dubbed" : "subbed";
  const exact = tabs.find((tab) => tab.version === version);
  if (exact) return { tab: exact, fellBack: false };
  const other = tabs[0];
  return other ? { tab: other, fellBack: true } : null;
}

export const animeggProviderModule: CoreProviderModule = {
  providerId: ANIMEGG_PROVIDER_ID,
  manifest: animeggManifest,

  async search(input, context) {
    const query = input.query.trim();
    if (!query) return null;
    const html = await fetchText(animeggSearchPath(query), context);
    const results = parseAnimeggSearchResults(html).slice(0, 40);

    return results.map((result): ProviderSearchResult => {
      // Every AnimeGG entry is a series page, even one-episode films; the
      // catalog exposes no film flag, so nothing here may claim one.
      return {
        id: result.slug,
        type: "series",
        title: result.title,
        metadataSource: "AnimeGG",
        posterPath: result.posterUrl ?? null,
        ...(result.posterUrl
          ? { artwork: { posterUrl: result.posterUrl, thumbnailUrl: result.posterUrl } }
          : {}),
        ...(result.episodeCount ? { episodeCount: result.episodeCount } : {}),
        ...(result.altNames.length > 0 ? { altNames: result.altNames } : {}),
        externalIds: { providerNativeIds: { [ANIMEGG_PROVIDER_ID]: result.slug } },
      };
    });
  },

  async listEpisodes(input, context) {
    const slug = await locateAnimeggShow(input.title, context);
    if (!slug) return null;
    const html = await fetchText(animeggSeriesPath(slug), context);
    const numbers = parseAnimeggEpisodeNumbers(html, slug);
    if (numbers.length === 0) return null;

    return numbers.map((episode): ProviderEpisodeOption => ({
      index: episode,
      label: `Episode ${episode}`,
      totalEpisodeCount: numbers.length,
      externalIds: { providerNativeIds: { [ANIMEGG_PROVIDER_ID]: slug } },
    }));
  },

  async resolve(input, context) {
    const startedAt = context.now();
    const events: ProviderTraceEvent[] = [];
    const cachePolicy: CachePolicy = animeggManifest.cachePolicy;

    const fail = (
      code: Parameters<typeof createExhaustedResult>[3]["code"],
      message: string,
      retryable = false,
    ) =>
      createExhaustedResult(
        input,
        context,
        ANIMEGG_PROVIDER_ID,
        { code, message, retryable },
        { cachePolicy, events, startedAt },
      );

    // An HTTP status is evidence, not a transport fault: surface the
    // classified code/retryability instead of a blanket retryable
    // network-error, so a catalog-miss 404 does not re-run the resolve or
    // degrade provider health. Check cancellation before timeout classification
    // because AbortError matches timeout predicates.
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- catch-clause values arrive as unknown; instanceof narrows below.
    const failFetch = (label: string, error: unknown) => {
      if (error instanceof ProviderHttpError) {
        return fail(error.code, `AnimeGG ${label} failed: ${describe(error)}`, error.retryable);
      }
      if (context.signal?.aborted) {
        return fail("cancelled", `AnimeGG ${label} was cancelled`, false);
      }
      if (error instanceof ProviderHostsRetiredError) {
        return fail("provider-unavailable", `AnimeGG ${label} failed: ${describe(error)}`, false);
      }
      if (isTimeoutError(error)) {
        return fail("timeout", `AnimeGG ${label} failed: ${describe(error)}`, true);
      }
      return fail("network-error", `AnimeGG ${label} failed: ${describe(error)}`, true);
    };

    if (input.mediaKind !== "anime") {
      return fail("unsupported-title", "AnimeGG only supports anime");
    }
    let slug: string | null;
    try {
      slug = await locateAnimeggShow(input.title, context, events);
    } catch (error) {
      return failFetch("search", error);
    }
    if (!slug) {
      return fail("not-found", `AnimeGG has no show that is clearly "${input.title.title}"`);
    }

    const episode = selectProviderEpisodeNumber(input.episode);
    const audio = resolveAnimeAudioIntent(input.preferredAudioLanguage ?? "original");
    let episodeUrl = animeggEpisodePath(slug, episode);

    let episodePage: Awaited<ReturnType<typeof fetchPage>>;
    try {
      episodePage = await fetchPage(episodeUrl, context);
    } catch (error) {
      // Some series use a different slug for episode URLs than for `/series/`
      // (e.g. `attack-on-titan` -> `/shingeki-no-kyojin-episode-1`).
      if (!(error instanceof ProviderHttpError) || error.code !== "not-found") {
        return failFetch("episode page", error);
      }
      try {
        const series = await fetchPage(animeggSeriesPath(slug), context);
        const fallbackPath = parseAnimeggEpisodePath(series.html, episode);
        if (!fallbackPath) return failFetch("episode page", error);
        episodeUrl = new URL(fallbackPath, series.url).toString();
        episodePage = await fetchPage(episodeUrl, context);
      } catch (fallbackError) {
        return failFetch("episode page", fallbackError);
      }
    }
    const tabs = parseAnimeggEpisodeTabs(episodePage.html);
    const picked = selectAnimeggTab(tabs, audio.catalogMode);
    if (!picked) {
      return fail("not-found", `AnimeGG has no player for ${slug} episode ${episode}`);
    }
    // The tab list declares every version the episode actually has — subbed,
    // dubbed, or both — so the panel can offer the other lane instead of a
    // silent same-mode re-resolve.
    const availableModes = [
      ...new Set(
        tabs.map((tab) => (tab.version === "dubbed" ? ("dub" as const) : ("sub" as const))),
      ),
    ];
    if (availableModes.length > 0) {
      emitTraceEvent(events, context, {
        type: "inventory:audio-modes",
        providerId: ANIMEGG_PROVIDER_ID,
        message: `AnimeGG episode exposes ${availableModes.join(" and ")} audio modes`,
        attributes: { modes: availableModes.join(",") },
      });
    }
    if (picked.fellBack) {
      emitTraceEvent(events, context, {
        type: "audio:fallback",
        providerId: ANIMEGG_PROVIDER_ID,
        message: `AnimeGG has no ${audio.catalogMode} for episode ${episode}; playing ${picked.tab.version}`,
      });
    }

    const presentation = picked.tab.version === "dubbed" ? "dub" : "sub";
    let embedPage: Awaited<ReturnType<typeof fetchPage>>;
    try {
      const embed = new URL(animeggEmbedPath(picked.tab.embedId));
      embedPage = await fetchPage(new URL(embed.pathname, episodePage.url).href, context);
    } catch (error) {
      return failFetch("embed", error);
    }

    const sourceId = `source:${ANIMEGG_PROVIDER_ID}:${picked.tab.mirror.toLowerCase()}:${presentation}`;
    const streams: StreamCandidate[] = [];
    for (const source of parseAnimeggEmbedSources(embedPage.html)) {
      const url = animeggStreamUrl(source.file, embedPage.url);
      if (!url) continue;
      const quality = animeQualityFields(source.label);
      streams.push({
        id: createStreamId(ANIMEGG_PROVIDER_ID, [slug, episode, presentation, source.file]),
        providerId: ANIMEGG_PROVIDER_ID,
        sourceId,
        url,
        protocol: "mp4",
        container: "mp4",
        // The CDN behind the /play redirect refuses a request with no referer
        // ("bad hand off"): mpv writes no frame without this, and one frame with
        // it. animegg.org itself 302s either way, so only the player sees this.
        headers: { referer: episodePage.url, "user-agent": USER_AGENT },
        qualityLabel: quality.qualityLabel,
        qualityRank: quality.qualityRank,
        presentation,
        audioLanguages: presentation === "dub" ? ["en"] : ["ja"],
        flavorLabel: presentation === "dub" ? "Dub" : "Sub",
        flavorArchetype: formatAnimeSourceArchetype({
          audio: presentation,
          detail: presentation === "dub" ? "Dub" : "Sub",
        }),
        serverName: picked.tab.mirror,
        // The subbed version burns English into the picture; there is no track
        // to offer, and claiming one would put a second set of subtitles on it.
        ...(presentation === "sub"
          ? { subtitleDelivery: "hardcoded" as const, hardSubLanguage: "en" }
          : {}),
        confidence: 0.9,
        cachePolicy,
        languageEvidence: [
          {
            role: "audio",
            normalizedLanguage: presentation === "dub" ? "en" : "ja",
            nativeLabel: picked.tab.version,
            sourceId,
            confidence: 0.85,
          },
        ],
      });
    }

    if (streams.length === 0) {
      return fail("not-found", `AnimeGG embed listed no playable file for ${slug} ${episode}`);
    }

    const selection = selectReadyStream(streams, {
      startupPriority: input.startupPriority,
      qualityPreference: input.qualityPreference,
      preferredStreamId: input.preferredStreamId,
      // All rows share the already selected mirror/audio lane. Its source pin
      // must not promote the first quality rung above the requested quality.
      preferredSourceId: input.preferredSourceId === sourceId ? undefined : input.preferredSourceId,
      favoriteSourceNames: input.favoriteSourceNames,
    });

    // Resolve `/play/` -> `s*.vidcache.net` once so the gate probes the final
    // host directly and mpv skips the duplicate 3-hop redirect chain.
    const resolvedSelected = await resolveAnimeggStreamRedirect(selection.selected, context);
    if (context.signal?.aborted) {
      return fail("cancelled", "AnimeGG redirect resolution was cancelled");
    }
    const candidateStreams =
      resolvedSelected.url === selection.selected.url
        ? streams
        : streams.map((stream) => (stream.id === resolvedSelected.id ? resolvedSelected : stream));

    // Resolve gate: probe the selected stream with its own headers before
    // reporting success. Keep the chosen rung first (including fast/explicit
    // picks), then walk the remaining ladder by quality rather than page order.
    const gated = await selectVerifiedStream({
      streams: [
        resolvedSelected,
        ...selection.ordered.filter((stream) => stream.id !== resolvedSelected.id),
      ],
      context,
      signal: context.signal,
      maxProbes: 3,
    });
    if (context.signal?.aborted) {
      return fail("cancelled", "AnimeGG resolve-gate probe was cancelled");
    }
    if (!gated.accepted) {
      return fail("not-found", `AnimeGG selected stream is unreachable (${gated.reason})`, true);
    }
    const shippedStreams = dropRefusedStreams(candidateStreams, gated.refusals);

    const inventory: ProviderSourceCandidate[] = [
      createSourceCandidateFromStream({
        providerId: ANIMEGG_PROVIDER_ID,
        stream: gated.stream,
        label: `${picked.tab.mirror} · ${formatAnimeSourceDetail({
          audio: presentation,
          subtitleMode: presentation === "sub" ? "hard" : "unknown",
        })}`,
        selected: true,
        cachePolicy,
      }),
    ];
    const variants: ProviderVariantCandidate[] = shippedStreams.map((stream) =>
      createVariantCandidateFromStream({ providerId: ANIMEGG_PROVIDER_ID, stream }),
    );

    const resolved: ProviderResolveResult = {
      status: "resolved",
      providerId: ANIMEGG_PROVIDER_ID,
      selectedStreamId: gated.stream.id,
      selectionDecision: { ...selection.decision, selectedQualityRank: gated.stream.qualityRank },
      sources: inventory,
      streams: shippedStreams,
      variants,
      subtitles: [],
      failures: [],
      release: input.episode?.release,
      artwork: input.episode?.artwork,
      externalIds: {
        anilistId: input.title.externalIds?.anilistId ?? input.title.anilistId,
        providerNativeIds: { [ANIMEGG_PROVIDER_ID]: slug },
      },
      cachePolicy,
      trace: createResolveTrace({
        title: input.title,
        episode: input.episode,
        providerId: ANIMEGG_PROVIDER_ID,
        streamId: gated.stream.id,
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
