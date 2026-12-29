import type { CoreProviderModule } from "@kunai/core";
import type {
  ProviderEpisodeListInput,
  ProviderEpisodeOption,
  ProviderResolveInput,
  ProviderRuntimeContext,
  ProviderSearchInput,
  ProviderSearchResult,
} from "@kunai/types";
import { ProviderHttpError } from "@kunai/types";
import { z } from "zod";

import { resolveAnimeAudioIntent } from "../shared/anime-audio-intent";
import { formatAnimeEpisodeLabel } from "../shared/anime-metadata";
import { markupToPlainText } from "../shared/markup-text";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceStreamInput,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import { TTLCache } from "../shared/provider-cache";
import {
  episodeNumberFromProviderIdentity,
  selectProviderEpisodeNumber,
} from "../shared/provider-episode-number";
import { createProviderJsonFetch } from "../shared/provider-json-fetch";
import { matchProviderCatalogTitle } from "../shared/provider-title-match";
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { ANILIGHT_PROVIDER_ID, anilightManifest } from "./manifest";
import { anilightApiFetch } from "./transport";

export { ANILIGHT_PROVIDER_ID };

const API_BASE = "https://api.anilight.live/api";
const SITE_ORIGIN = "https://anilight.live";
const FETCH_TIMEOUT_MS = 20_000;
const PRIMARY_SOURCES_TIMEOUT_MS = 5_000;
const WATCH_CACHE_TTL_MS = 5 * 60_000;
const WATCH_CACHE_MAX_ENTRIES = 64;
const SESSION_FALLBACK_TTL_MS = 5 * 60_000;
const SESSION_MAX_TTL_MS = 24 * 60 * 60_000;
const SESSION_EXPIRY_HEADROOM_MS = 60_000;
const USER_AGENT = CHROME_137_USER_AGENT;

function nowMs(context: ProviderRuntimeContext): number {
  return Date.parse(context.now()) || Date.now();
}

function cacheScopeFor(context: ProviderRuntimeContext): object {
  return context.fetch ?? context;
}

const watchCacheByScope = new WeakMap<object, TTLCache<string, AniLightWatchPayload>>();

function watchCacheFor(context: ProviderRuntimeContext): TTLCache<string, AniLightWatchPayload> {
  const scope = cacheScopeFor(context);
  let cache = watchCacheByScope.get(scope);
  if (!cache) {
    cache = new TTLCache<string, AniLightWatchPayload>(WATCH_CACHE_TTL_MS, {
      maxEntries: WATCH_CACHE_MAX_ENTRIES,
      now: () => nowMs(context),
    });
    watchCacheByScope.set(scope, cache);
  }
  return cache;
}

type CachedSession = {
  readonly token: string;
  readonly expiresAt: number;
};

const sessionCacheByScope = new WeakMap<object, CachedSession>();
const sessionInflightByScope = new WeakMap<object, Promise<string>>();

function invalidateSourceSession(context: ProviderRuntimeContext, token: string): void {
  const scope = cacheScopeFor(context);
  if (sessionCacheByScope.get(scope)?.token === token) {
    sessionCacheByScope.delete(scope);
  }
}

type AniLightTitle = {
  readonly romaji?: string;
  readonly english?: string;
  readonly native?: string;
};

interface AniLightAnimeRow {
  readonly id?: number;
  readonly slug?: string;
  readonly anilistId?: number;
  readonly idMal?: number;
  readonly title?: AniLightTitle;
  readonly episodes?: number;
  readonly subEpisodes?: number;
  readonly dubEpisodes?: number;
  readonly seasonYear?: number;
  readonly description?: string;
  readonly coverImage?: { readonly large?: string; readonly extraLarge?: string };
  readonly bannerImage?: string;
  readonly status?: string;
}

const aniLightEpisodeSchema = z.object({
  number: z.number().optional(),
  epNum: z.number().optional(),
  title: z.string().optional(),
  img: z.string().optional(),
  airedAt: z.string().optional(),
  sub: z.boolean().optional(),
  dub: z.boolean().optional(),
  subReleased: z.boolean().optional(),
  dubReleased: z.boolean().optional(),
});

const aniLightEpisodeEntrySchema = z.union([
  z.number().transform((number): z.infer<typeof aniLightEpisodeSchema> => ({
    number,
    sub: true,
    dub: false,
  })),
  aniLightEpisodeSchema,
]);

const aniLightWatchPayloadSchema = z.object({
  id: z.number().optional(),
  episodes: z.array(aniLightEpisodeEntrySchema).optional(),
  subEpisodes: z.number().optional(),
  dubEpisodes: z.number().optional(),
});

type AniLightWatchPayload = z.infer<typeof aniLightWatchPayloadSchema>;

interface AniLightTrack {
  readonly id?: string;
  readonly url?: string;
  readonly file?: string;
  readonly kind?: string;
  readonly lang?: string;
  readonly label?: string;
  readonly default?: boolean;
}

interface AniLightSource {
  readonly url?: string | readonly string[];
  readonly type?: string;
  readonly quality?: string;
}

interface AniLightSourcesPayload {
  readonly audio?: unknown;
  readonly tracks?: readonly AniLightTrack[];
  readonly sources?: readonly AniLightSource[];
  readonly provider?: string;
  readonly streamProxies?: readonly string[];
}

interface AniLightResolvedShow {
  readonly slug: string;
  readonly row?: AniLightAnimeRow;
}

const fetchJson = createProviderJsonFetch({
  providerId: ANILIGHT_PROVIDER_ID,
  label: "AniLight",
  origin: SITE_ORIGIN,
  userAgent: USER_AGENT,
  timeoutMs: FETCH_TIMEOUT_MS,
});

async function checkExists(
  anilistId: string,
  context: ProviderRuntimeContext,
): Promise<string | null> {
  const data = await fetchJson<{ exists?: boolean; slug?: string }>(
    playerNetworkContext(context),
    `${API_BASE}/anime/check-exists?anilistId=${encodeURIComponent(anilistId)}`,
    "anilist lookup",
  );
  return data?.exists && data.slug ? data.slug : null;
}

async function searchRows(query: string, context: ProviderRuntimeContext) {
  const rows = await fetchJson<readonly AniLightAnimeRow[]>(
    playerNetworkContext(context),
    `${API_BASE}/search?q=${encodeURIComponent(query)}&hideAdult=true`,
    "search",
  );
  return Array.isArray(rows) ? rows : [];
}

function providerNativeId(
  title: ProviderResolveInput["title"] | ProviderEpisodeListInput["title"],
) {
  const native = title.externalIds?.providerNativeIds?.[ANILIGHT_PROVIDER_ID];
  if (native) return native;
  if (title.id.startsWith(`${ANILIGHT_PROVIDER_ID}:`)) {
    return title.id.slice(ANILIGHT_PROVIDER_ID.length + 1);
  }
  return undefined;
}

async function resolveShow(
  title: ProviderResolveInput["title"] | ProviderEpisodeListInput["title"],
  context: ProviderRuntimeContext,
): Promise<AniLightResolvedShow | null> {
  const native = providerNativeId(title);
  if (native) return { slug: native };
  const anilistId = title.externalIds?.anilistId ?? title.anilistId;
  if (anilistId) {
    const bridged = context.titleBridge?.get({
      providerId: ANILIGHT_PROVIDER_ID,
      catalogKind: "anime",
      catalogId: `anilist:${anilistId}`,
    });
    if (bridged) return { slug: bridged };
    const slug = await checkExists(anilistId, context).catch(() => null);
    if (slug) {
      context.titleBridge?.set({
        providerId: ANILIGHT_PROVIDER_ID,
        catalogKind: "anime",
        catalogId: `anilist:${anilistId}`,
        nativeId: slug,
      });
      return { slug };
    }
  }

  const rows = await searchRows(title.title, context);
  const match = matchProviderCatalogTitle(
    rows.map((row) => ({
      slug: row.slug ?? "",
      title: row.title?.romaji ?? row.title?.english ?? "",
      englishTitle: row.title?.english,
      altNames: [row.title?.native].filter((name): name is string => Boolean(name)),
      year: row.seasonYear,
    })),
    { title: title.title, year: title.year, altNames: title.aliases },
  );
  return match?.slug ? { slug: match.slug } : null;
}

async function fetchWatch(
  slug: string,
  context: ProviderRuntimeContext,
): Promise<AniLightWatchPayload | null> {
  const cache = watchCacheFor(context);
  const cached = cache.get(slug);
  if (cached) return cached;
  const body = await fetchJson<unknown>(
    playerNetworkContext(context),
    `${API_BASE}/watch/${encodeURIComponent(slug)}`,
    "episode catalog",
  );
  const parsed = aniLightWatchPayloadSchema.safeParse(body);
  if (!parsed.success) return null;
  cache.set(slug, parsed.data);
  return parsed.data;
}

function playerNetworkContext(context: ProviderRuntimeContext): ProviderRuntimeContext {
  const fetchPort = context.fetch;
  if (!fetchPort) return context;
  const fallbackFetch = fetchPort.fetch.bind(fetchPort);
  const boundProbe = fetchPort.probeFetch?.bind(fetchPort);
  const doFetch = async (input: string | URL | Request, init?: RequestInit) => {
    if (!boundProbe) return fallbackFetch(input, init);
    try {
      return await boundProbe(input, init);
    } catch (error) {
      if (init?.signal?.aborted || context.signal?.aborted) throw error;
      return fallbackFetch(input, init);
    }
  };
  return {
    ...context,
    fetch: {
      ...fetchPort,
      fetch: (input, init) => anilightApiFetch(context, input, init, doFetch),
    },
  };
}

async function createSourceSession(
  context: ProviderRuntimeContext,
  forceRefresh = false,
): Promise<string> {
  const scope = cacheScopeFor(context);
  const now = nowMs(context);
  if (!forceRefresh) {
    const cached = sessionCacheByScope.get(scope);
    if (cached && cached.expiresAt - SESSION_EXPIRY_HEADROOM_MS > now) {
      return cached.token;
    }
    const inflight = sessionInflightByScope.get(scope);
    if (inflight) return inflight;
  }

  const request = (async () => {
    const data = await fetchJson<{ sessionToken?: string; expiresAt?: number }>(
      playerNetworkContext(context),
      `${API_BASE}/sources/session`,
      "source session",
      { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } },
    );
    if (!data?.sessionToken) {
      throw new ProviderHttpError({
        providerId: ANILIGHT_PROVIDER_ID,
        stage: "source session",
        message: "AniLight source session response carried no sessionToken",
        code: "parse-failed",
        retryable: false,
      });
    }
    const rawExpiry =
      typeof data.expiresAt === "number" && Number.isFinite(data.expiresAt)
        ? data.expiresAt
        : now + SESSION_FALLBACK_TTL_MS;
    const expiresAt = Math.min(rawExpiry, now + SESSION_MAX_TTL_MS);
    sessionCacheByScope.set(scope, { token: data.sessionToken, expiresAt });
    return data.sessionToken;
  })();

  sessionInflightByScope.set(scope, request);
  try {
    return await request;
  } finally {
    if (sessionInflightByScope.get(scope) === request) {
      sessionInflightByScope.delete(scope);
    }
  }
}

async function fetchSources(
  context: ProviderRuntimeContext,
  input: {
    readonly slug: string;
    readonly episode: number;
    readonly language: "sub" | "dub";
    readonly backup: boolean;
    readonly sessionToken: string;
  },
): Promise<AniLightSourcesPayload | null> {
  const params = new URLSearchParams({
    slug: input.slug,
    episode: String(input.episode),
    language: input.language,
  });
  if (input.backup) params.set("backup", "true");
  return fetchJson<AniLightSourcesPayload>(
    playerNetworkContext(context),
    `${API_BASE}/sources?${params.toString()}`,
    input.backup ? "backup sources" : "sources",
    { headers: { "x-source-session": input.sessionToken } },
  );
}

function mediaUrls(
  value: string | readonly string[] | undefined,
  proxies: readonly string[] | undefined,
) {
  const raw = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const entry of raw) {
    if (!entry?.trim()) continue;
    if (/^https?:\/\//i.test(entry)) {
      out.push(entry);
      continue;
    }
    for (const proxy of proxies ?? []) {
      if (!/^https:\/\//i.test(proxy)) continue;
      out.push(`${proxy.replace(/\/+$/, "")}/e/${entry}`);
    }
  }
  return [...new Set(out)];
}

function captionUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (/^https?:\/\//i.test(value)) return value;
  return `${API_BASE}/proxy/captions?token=${encodeURIComponent(value)}`;
}

function collectSources(
  payload: AniLightSourcesPayload | null,
  input: {
    readonly mode: "sub" | "dub";
    readonly backup: boolean;
    readonly episode: number;
  },
  streams: MultiSourceStreamInput[],
  subtitles: MultiSourceSubtitleInput[],
): string | null {
  const upstream = payload?.provider?.trim() || (input.backup ? "backup" : "primary");
  const sourceKey = `${input.mode}-${upstream}${input.backup ? "-backup" : ""}`;
  const sourceLabel = `${input.mode === "dub" ? "Dub" : "Sub"} ${upstream}${input.backup ? " backup" : ""}`;
  const subtitleLanguages = [
    ...new Set(
      (payload?.tracks ?? [])
        .filter((track) => track.kind !== "thumbnails")
        .map((track) => normalizeIsoLanguageCode(track.lang ?? track.label) ?? track.lang)
        .filter((language): language is string => Boolean(language)),
    ),
  ];
  for (const track of payload?.tracks ?? []) {
    if (track.kind === "thumbnails") continue;
    const url = captionUrl(track.file ?? track.url);
    if (!url) continue;
    subtitles.push({
      sourceKey,
      url,
      language: normalizeIsoLanguageCode(track.lang ?? track.label) ?? track.lang,
      label: track.label ?? track.lang,
      type: "vtt",
    });
  }
  for (const source of payload?.sources ?? []) {
    for (const url of mediaUrls(source.url, payload?.streamProxies)) {
      streams.push({
        sourceKey,
        sourceLabel,
        url,
        qualityHint: source.quality,
        protocol: source.type === "hls" ? "hls" : source.type === "mp4" ? "mp4" : undefined,
        audioLanguages: [input.mode === "dub" ? "en" : "ja"],
        presentation: input.mode,
        subtitleDelivery: subtitleLanguages.length > 0 ? "external" : undefined,
        subtitleLanguages,
        headers: {
          Referer: `${SITE_ORIGIN}/`,
          Origin: SITE_ORIGIN,
        },
        metadata: {
          audioMode: input.mode,
          upstreamProvider: upstream,
          backup: input.backup,
          episode: input.episode,
        },
      });
    }
  }
  return sourceKey;
}

type BackupState = {
  askBackup: () => Promise<MultiSourceResolvePayload | null>;
  triedBackup: boolean;
};

async function fetchAnilightPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
  backupState: BackupState,
): Promise<MultiSourceResolvePayload | null> {
  const show = await resolveShow(input.title, context);
  if (!show) return null;
  const watch = await fetchWatch(show.slug, context);
  const entries = watch?.episodes ?? [];
  if (entries.length === 0) return null;
  const requestedEpisode =
    episodeNumberFromProviderIdentity(input.episode, ANILIGHT_PROVIDER_ID) ??
    selectProviderEpisodeNumber(input.episode);
  const entry = entries.find(
    (candidate) => (candidate.number ?? candidate.epNum) === requestedEpisode,
  );
  if (!entry) return null;
  const details = entry;
  const preferredSourceMode = input.preferredSourceId?.includes(":dub")
    ? "dub"
    : input.preferredSourceId?.includes(":sub")
      ? "sub"
      : undefined;
  const mode =
    preferredSourceMode ??
    resolveAnimeAudioIntent(
      input.preferredAudioLanguage ?? input.preferredPresentation ?? "original",
    ).catalogMode;
  const available =
    mode === "dub" ? (details.dub ?? details.dubReleased) : (details.sub ?? details.subReleased);
  if (!available) {
    throw new ProviderHttpError({
      providerId: ANILIGHT_PROVIDER_ID,
      stage: "sources",
      message: `AniLight episode ${requestedEpisode} has no ${mode} audio`,
      code: "not-found",
      retryable: false,
    });
  }

  let sessionToken = await createSourceSession(context);
  const externalIds = {
    anilistId: input.title.externalIds?.anilistId ?? input.title.anilistId,
    malId: input.title.externalIds?.malId ?? input.title.malId,
    providerNativeIds: { [ANILIGHT_PROVIDER_ID]: show.slug },
  };
  const ask = async (backup: boolean, timeoutMs?: number) => {
    const streams: MultiSourceStreamInput[] = [];
    const subtitles: MultiSourceSubtitleInput[] = [];
    const callSignal =
      timeoutMs !== undefined
        ? context.signal
          ? AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)])
          : AbortSignal.timeout(timeoutMs)
        : context.signal;
    const callContext =
      callSignal === context.signal ? context : { ...context, signal: callSignal };
    try {
      let payload: AniLightSourcesPayload | null;
      try {
        payload = await fetchSources(callContext, {
          slug: show.slug,
          episode: requestedEpisode,
          language: mode,
          backup,
          sessionToken,
        });
      } catch (error) {
        // Refresh a cached session token once on 401/403 (never on 429).
        if (
          error instanceof ProviderHttpError &&
          (error.status === 401 || error.status === 403) &&
          !context.signal?.aborted
        ) {
          invalidateSourceSession(context, sessionToken);
          sessionToken = await createSourceSession(context, true);
          payload = await fetchSources(callContext, {
            slug: show.slug,
            episode: requestedEpisode,
            language: mode,
            backup,
            sessionToken,
          });
        } else {
          throw error;
        }
      }
      collectSources(payload, { mode, backup, episode: requestedEpisode }, streams, subtitles);
      return { streams, subtitles };
    } catch (error) {
      return { streams: [], subtitles: [], error };
    }
  };

  // Expose lazy backup lookup so a failed resolve-gate probe on the primary
  // stream can still fall back to backup without issuing two /sources calls
  // on every healthy start.
  backupState.askBackup = async () => {
    if (backupState.triedBackup || context.signal?.aborted) return null;
    backupState.triedBackup = true;
    const backup = await ask(true);
    if (!backup.streams.length) return null;
    return { streams: backup.streams, subtitles: backup.subtitles, externalIds };
  };

  const complete =
    input.intent === "refresh" ||
    input.preferredSourceId ||
    input.preferredStreamId ||
    input.favoriteSourceNames?.length ||
    input.startupPriority === "quality-first";
  if (complete) {
    backupState.triedBackup = true;
    const results = await Promise.all([ask(false), ask(true)]);
    context.signal?.throwIfAborted();
    const streams = results.flatMap((result) => result.streams);
    const subtitles = results.flatMap((result) => (result.streams.length ? result.subtitles : []));
    if (!streams.length) {
      const [primary, backup] = results;
      if (primary?.error) throw primary.error;
      if (
        backup?.error &&
        !(backup.error instanceof ProviderHttpError && backup.error.code === "not-found")
      ) {
        throw backup.error;
      }
    }
    return { streams, subtitles, externalIds };
  }

  // Ask primary first so healthy starts send only one /sources request.
  const primary = await ask(false, PRIMARY_SOURCES_TIMEOUT_MS);
  context.signal?.throwIfAborted();
  if (primary.streams.length > 0) {
    return { streams: primary.streams, subtitles: primary.subtitles, externalIds };
  }
  // Never pile onto a 429 rate limit with a backup request.
  if (primary.error instanceof ProviderHttpError && primary.error.status === 429) {
    throw primary.error;
  }

  backupState.triedBackup = true;
  const backup = await ask(true);
  context.signal?.throwIfAborted();
  if (backup.streams.length > 0) {
    return { streams: backup.streams, subtitles: backup.subtitles, externalIds };
  }
  if (primary.error) throw primary.error;
  if (
    backup.error &&
    !(backup.error instanceof ProviderHttpError && backup.error.code === "not-found")
  ) {
    throw backup.error;
  }
  return { streams: [], subtitles: [], externalIds };
}

export const anilightProviderModule: CoreProviderModule = {
  providerId: ANILIGHT_PROVIDER_ID,
  manifest: anilightManifest,

  async search(
    input: ProviderSearchInput,
    context,
  ): Promise<readonly ProviderSearchResult[] | null> {
    let rows: readonly AniLightAnimeRow[];
    try {
      rows = await searchRows(input.query, context);
    } catch {
      return null;
    }
    return rows.slice(0, 40).map((row) => {
      const title =
        row.title?.english ?? row.title?.romaji ?? row.title?.native ?? row.slug ?? "Untitled";
      const modes = [
        (row.subEpisodes ?? 0) > 0 ? ("sub" as const) : null,
        (row.dubEpisodes ?? 0) > 0 ? ("dub" as const) : null,
      ].filter((mode): mode is "sub" | "dub" => Boolean(mode));
      return {
        id: row.slug ?? String(row.id ?? ""),
        type: "series" as const,
        title,
        year: row.seasonYear ? String(row.seasonYear) : undefined,
        overview: row.description,
        posterPath: row.coverImage?.extraLarge ?? row.coverImage?.large ?? null,
        metadataSource: "AniLight",
        episodeCount: row.episodes,
        availableAudioModes: modes,
        subtitleAvailability: "softsub" as const,
        englishTitle: row.title?.english,
        nativeTitle: row.title?.native,
        altNames: [row.title?.romaji, row.title?.native].filter((name): name is string =>
          Boolean(name),
        ),
        externalIds: {
          anilistId: row.anilistId ? String(row.anilistId) : undefined,
          malId: row.idMal ? String(row.idMal) : undefined,
          providerNativeIds: row.slug ? { [ANILIGHT_PROVIDER_ID]: row.slug } : undefined,
        },
        artwork: {
          posterUrl: row.coverImage?.extraLarge ?? row.coverImage?.large,
          backdropUrl: row.bannerImage,
        },
      };
    });
  },

  async listEpisodes(
    input: ProviderEpisodeListInput,
    context,
  ): Promise<readonly ProviderEpisodeOption[] | null> {
    let show: AniLightResolvedShow | null;
    let watch: AniLightWatchPayload | null;
    try {
      show = await resolveShow(input.title, context);
      if (!show) return null;
      watch = await fetchWatch(show.slug, context);
    } catch {
      return null;
    }
    const entries = watch?.episodes ?? [];
    return entries.flatMap((entry) => {
      const number = entry.number ?? entry.epNum;
      if (!number) return [];
      const name = entry.title && markupToPlainText(entry.title);
      return [
        {
          index: number,
          label: formatAnimeEpisodeLabel(number, name),
          ...(name ? { name } : null),
          detail: `Episode ${number}`,
          totalEpisodeCount: entries.length,
          providerEpisodeIdentity: { providerId: ANILIGHT_PROVIDER_ID, value: `ep:${number}` },
          release: entry.airedAt
            ? { airDate: entry.airedAt, status: "released" as const }
            : undefined,
          artwork: entry.img ? { thumbnailUrl: entry.img } : undefined,
        },
      ];
    });
  },

  async resolve(input, context) {
    const backupState: BackupState = {
      askBackup: async () => null,
      triedBackup: false,
    };
    const resolve = (fetchPayload: () => Promise<MultiSourceResolvePayload | null>) =>
      resolveMultiSourceProvider({
        providerId: ANILIGHT_PROVIDER_ID,
        label: "AniLight",
        input,
        context,
        supportedMediaKinds: ["anime"],
        unsupportedMessage: "AniLight only supports anime",
        traceMessage: "Resolved AniLight proxied direct stream",
        requireVerifiedStream: true,
        fetchPayload,
      });
    const first = await resolve(() => fetchAnilightPayload(input, context, backupState));
    if (first.status === "resolved") {
      return backupState.triedBackup ? first : { ...first, inventoryIncomplete: true };
    }
    if (backupState.triedBackup || context.signal?.aborted) return first;
    // Never pile onto a 429 rate limit with a backup request.
    if (first.failures.some((failure) => failure.code === "rate-limited")) return first;
    const late = await backupState.askBackup();
    return late ? await resolve(async () => late) : first;
  },
};
