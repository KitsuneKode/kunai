import type { CoreProviderModule } from "@kunai/core";
import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { ProviderHttpError } from "../runtime/fetch";
import { readBoundedTextBody } from "../shared/bounded-text-body";
import { resolveTmdbCatalogId } from "../shared/catalog-id";
import {
  readPlaybackMaster,
  parseHlsMasterMaxHeight,
  parseHlsMasterRenditions,
  qualityLabelForClass,
} from "../shared/hls-ladder";
import { indexOfTagName } from "../shared/markup-text";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import {
  createDirectProviderResponseFetch,
  createProviderJsonFetch,
} from "../shared/provider-json-fetch";
import { normalizeIsoLanguageCode, normalizeIsoLanguageList } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { VUMETO_PROVIDER_ID, vumetoManifest } from "./manifest";

export { VUMETO_PROVIDER_ID };

const VUMETO_SITE_ORIGIN = "https://vumeto.live";
const VUMETO_PLAYER_ORIGIN = "https://player.vumeto.live";
const DEFAULT_PROVIDER_SLOT = "stream-library";

const getEmbed = createDirectProviderResponseFetch(VUMETO_PROVIDER_ID, "Vumeto", 10_000);
const fetchVumetoJson = createProviderJsonFetch({
  providerId: VUMETO_PROVIDER_ID,
  label: "Vumeto",
  origin: VUMETO_PLAYER_ORIGIN,
  userAgent: CHROME_137_USER_AGENT,
  timeoutMs: 7_000,
});

interface VumetoSubtitleRow {
  readonly url?: string;
  readonly language?: string;
  readonly lang?: string;
  readonly label?: string;
  readonly format?: string;
}

interface VumetoSourceRow {
  readonly url?: string;
  readonly directUrl?: string;
  readonly label?: string;
  readonly quality?: string;
  readonly language?: string;
  readonly type?: string;
  readonly provider?: string;
  readonly subtitles?: readonly VumetoSubtitleRow[];
}

interface VumetoResolveResponse {
  readonly sources?: readonly VumetoSourceRow[];
}

export interface VumetoEmbedSession {
  readonly token: string;
  readonly providers: readonly string[];
  readonly primaryProvider?: string;
}

const VALID_PROVIDER_SLOT = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

function absoluteHttpsUrl(raw: string | undefined): string | undefined {
  if (typeof raw !== "string" || !raw.startsWith("https://")) return undefined;
  return safeHttpsUrl(raw);
}

function parseProviderSlots(raw: string | undefined): readonly string[] {
  if (!raw || raw.length > 4096) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const slot = part.trim();
    if (!slot || !VALID_PROVIDER_SLOT.test(slot) || seen.has(slot)) continue;
    seen.add(slot);
    out.push(slot);
  }
  return out;
}

function orderedVumetoSlots(session: VumetoEmbedSession): readonly string[] {
  const ordered: string[] = [];
  const add = (slot: string | undefined) => {
    if (!slot || !VALID_PROVIDER_SLOT.test(slot) || ordered.includes(slot)) return;
    ordered.push(slot);
  };
  add(session.primaryProvider);
  add(DEFAULT_PROVIDER_SLOT);
  for (const slot of session.providers) {
    if (ordered.length >= 4) break;
    // The film endpoint only offers an in-player proxy for StreamM4U.
    if (slot === "aniembed" || slot === "streamm4u") continue;
    add(slot);
  }
  return ordered;
}

function safeHttpsUrl(raw: string | undefined, base?: string): string | undefined {
  if (typeof raw !== "string" || !raw) return undefined;
  try {
    const parsed = base ? new URL(raw, base) : new URL(raw);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
      return undefined;
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

function isSpace(char: string | undefined): boolean {
  return char !== undefined && " \t\r\n\f".includes(char);
}

/** Scan each attribute once, keeping all fields local to one complete tag. */
export function extractVumetoEmbedSession(html: string): VumetoEmbedSession | undefined {
  let cursor = 0;
  while (cursor < html.length) {
    const open = indexOfTagName(html, "meta", cursor);
    if (open < 0) return undefined;
    cursor = open + 5;
    let name: string | undefined;
    let content: string | undefined;
    let dataProviders: string | undefined;
    let primaryProvider: string | undefined;
    while (cursor < html.length) {
      const beforeSpace = cursor;
      while (isSpace(html[cursor])) cursor++;
      if (html[cursor] === ">" || html.startsWith("/>", cursor)) {
        if (
          name?.toLowerCase() === "vumeto-session" &&
          content &&
          /^[A-Za-z0-9._~+/=-]{16,256}$/.test(content)
        ) {
          return {
            token: content,
            providers: parseProviderSlots(dataProviders),
            primaryProvider:
              primaryProvider && VALID_PROVIDER_SLOT.test(primaryProvider.trim())
                ? primaryProvider.trim()
                : undefined,
          };
        }
        break;
      }
      if (cursor === beforeSpace) break;
      const start = cursor;
      while (
        cursor < html.length &&
        !isSpace(html[cursor]) &&
        !"'\"=<>/".includes(html.charAt(cursor))
      )
        cursor++;
      if (start === cursor) break;
      const key = html.slice(start, cursor).toLowerCase();
      let equals = cursor;
      while (isSpace(html[equals])) equals++;
      if (html[equals] !== "=") {
        // Ignore unrelated flags, leaving the separator for the next attribute.
        if (key === "name" || key === "content") break;
        continue;
      }
      cursor = equals + 1;
      while (isSpace(html[cursor])) cursor++;
      const quote = html[cursor];
      let value: string;
      if (quote === '"' || quote === "'") {
        const end = html.indexOf(quote, cursor + 1);
        if (end < 0) return undefined;
        value = html.slice(cursor + 1, end);
        cursor = end + 1;
      } else {
        const valueStart = cursor;
        while (
          cursor < html.length &&
          !isSpace(html[cursor]) &&
          !"'\"=<>".includes(html.charAt(cursor))
        )
          cursor++;
        if (cursor === valueStart) break;
        value = html.slice(valueStart, cursor);
      }
      if (key === "name") {
        if (name !== undefined) break;
        name = value;
      } else if (key === "content") {
        if (content !== undefined) break;
        content = value;
      } else if (key === "data-providers") {
        dataProviders = value;
      } else if (key === "data-primary-provider") {
        primaryProvider = value;
      }
    }
  }
  return undefined;
}

export function extractVumetoSessionToken(html: string): string | undefined {
  return extractVumetoEmbedSession(html)?.token;
}

function embedPathFor(
  input: ProviderResolveInput,
  tmdbId: number,
  providerSlot = DEFAULT_PROVIDER_SLOT,
):
  | {
      readonly embedUrl: string;
      readonly resolveUrl: string;
    }
  | undefined {
  if (input.mediaKind === "movie") {
    const params = new URLSearchParams({
      type: "movie",
      id: String(tmdbId),
      provider: providerSlot,
    });
    return {
      embedUrl: `${VUMETO_PLAYER_ORIGIN}/embed/movie/${tmdbId}`,
      resolveUrl: `${VUMETO_PLAYER_ORIGIN}/_player/resolve?${params}`,
    };
  }
  const season = input.episode?.season ?? 1;
  const episode = input.episode?.episode;
  if (!episode) return undefined;
  if (
    !Number.isSafeInteger(season) ||
    !Number.isSafeInteger(episode) ||
    season < 1 ||
    episode < 1
  ) {
    return undefined;
  }
  const params = new URLSearchParams({
    type: "tv",
    id: String(tmdbId),
    season: String(season),
    episode: String(episode),
    provider: providerSlot,
  });
  return {
    embedUrl: `${VUMETO_PLAYER_ORIGIN}/embed/tv/${tmdbId}/${season}/${episode}`,
    resolveUrl: `${VUMETO_PLAYER_ORIGIN}/_player/resolve?${params}`,
  };
}

function qualityHintFrom(
  raw: string | undefined,
  masterClass: number | undefined,
): string | undefined {
  if (masterClass) return qualityLabelForClass(masterClass);
  if (raw && /\b(?:2160p?|4k)\b/i.test(raw)) return "2160p";
  return qualityLabelForClass(Number(/\b(\d{3,4})p\b/i.exec(raw ?? "")?.[1] ?? 0));
}

async function fetchPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  const tmdbId = resolveTmdbCatalogId(input.title);
  if (!tmdbId) return null;
  const initialPaths = embedPathFor(input, tmdbId);
  if (!initialPaths) return null;

  const embed = await getEmbed(context, initialPaths.embedUrl, "embed", {
    headers: {
      Accept: "text/html",
      Referer: `${VUMETO_SITE_ORIGIN}/`,
      "User-Agent": CHROME_137_USER_AGENT,
    },
  });
  const embedHtml = await readBoundedTextBody(embed.body, undefined, context.signal);
  if (!embedHtml) return null;
  const session = extractVumetoEmbedSession(embedHtml);
  if (!session) return null;

  const [primarySlot, ...fallbackSlots] = orderedVumetoSlots(session);
  if (!primarySlot) return null;

  const fetchSlot = async (
    slot: string,
    slotSignal?: AbortSignal,
  ): Promise<{
    readonly slot: string;
    readonly source: VumetoSourceRow;
    readonly streamUrl: string;
  } | null> => {
    const paths = embedPathFor(input, tmdbId, slot);
    if (!paths) return null;
    const slotContext = slotSignal ? { ...context, signal: slotSignal } : context;
    const data = await fetchVumetoJson<VumetoResolveResponse>(
      slotContext,
      paths.resolveUrl,
      "resolve",
      {
        redirect: "error",
        headers: {
          Referer: paths.embedUrl,
          "X-Vumeto-Session": session.token,
        },
      },
    );
    for (const row of data?.sources ?? []) {
      // Prefer an explicit directUrl from the authorized resolve envelope.
      // Relative /media/* player-proxy URLs require the in-page player session
      // and refuse direct requests with HTTP 403.
      const streamUrl = absoluteHttpsUrl(row.directUrl) ?? absoluteHttpsUrl(row.url);
      if (!streamUrl) continue;
      return { slot, source: row, streamUrl };
    }
    return null;
  };

  const isStopStatus = (error: unknown): boolean =>
    error instanceof ProviderHttpError &&
    (error.status === 401 || error.status === 403 || error.status === 429);

  let picked: {
    readonly slot: string;
    readonly source: VumetoSourceRow;
    readonly streamUrl: string;
  } | null = null;
  let lastError: unknown;

  try {
    picked = await fetchSlot(primarySlot);
  } catch (error) {
    if (context.signal?.aborted || isStopStatus(error)) throw error;
    lastError = error;
  }

  if (!picked && fallbackSlots.length > 0 && !context.signal?.aborted) {
    // Query remaining advertised slots concurrently with a short timeout so a
    // single slow slot (e.g. moviebox-0930) cannot consume the 12s budget.
    const fallbackController = new AbortController();
    const timeoutId = setTimeout(() => fallbackController.abort(), 4_500);
    const fallbackSignal = context.signal
      ? AbortSignal.any([context.signal, fallbackController.signal])
      : fallbackController.signal;
    try {
      let guardError: unknown;
      picked = await Promise.any(
        fallbackSlots.map(async (slot) => {
          try {
            const found = await fetchSlot(slot, fallbackSignal);
            if (!found) throw new Error(`Vumeto slot ${slot} returned no direct stream`);
            return found;
          } catch (error) {
            if (isStopStatus(error) && !guardError) {
              guardError = error;
              fallbackController.abort();
            }
            throw error;
          }
        }),
      ).catch(() => {
        if (context.signal?.aborted) throw context.signal.reason;
        return null;
      });
      if (guardError) throw guardError;
    } finally {
      clearTimeout(timeoutId);
      fallbackController.abort();
    }
  }

  if (!picked) {
    if (lastError) throw lastError;
    return null;
  }

  const { slot: activeSlot, source, streamUrl } = picked;
  const headers = {
    Origin: VUMETO_PLAYER_ORIGIN,
    Referer: initialPaths.embedUrl,
    "User-Agent": CHROME_137_USER_AGENT,
  };

  let maxHeight: number | undefined;
  let masterAudio: readonly string[] = [];
  let masterSubLanguages: readonly string[] = [];
  const masterText = await readPlaybackMaster(context, streamUrl, headers, 4000);
  if (masterText) {
    maxHeight = parseHlsMasterMaxHeight(masterText);
    const renditions = parseHlsMasterRenditions(masterText, streamUrl);
    masterAudio = renditions.audioLanguages;
    masterSubLanguages = normalizeIsoLanguageList(
      renditions.subtitleTracks.flatMap((track) => (track.language ? [track.language] : [])),
    );
  }

  const audioCandidates = [...masterAudio];
  const rawLang = source.language?.trim();
  if (rawLang && rawLang.toLowerCase() !== "original" && rawLang.toLowerCase() !== "und") {
    const normalized = normalizeIsoLanguageCode(rawLang);
    if (normalized) audioCandidates.push(normalized);
  }
  const audioLanguages = normalizeIsoLanguageList(audioCandidates);

  const subtitles: MultiSourceSubtitleInput[] = [];
  for (const sub of source.subtitles ?? []) {
    const href = safeHttpsUrl(sub.url, VUMETO_PLAYER_ORIGIN);
    if (!href) continue;
    const rawSubLang = (sub.language ?? sub.lang ?? sub.label)?.trim();
    if (rawSubLang?.toLowerCase() === "und") continue;
    const lang = normalizeIsoLanguageCode(rawSubLang);
    if (!lang) continue;
    subtitles.push({
      sourceKey: activeSlot,
      url: href,
      language: lang,
      label: sub.label?.trim() || lang,
      type: sub.format ?? href,
    });
  }

  return {
    streams: [
      {
        sourceKey: activeSlot,
        sourceLabel:
          source.label?.trim() || (activeSlot === DEFAULT_PROVIDER_SLOT ? "Astra" : activeSlot),
        url: streamUrl,
        qualityHint: qualityHintFrom(source.quality, maxHeight),
        protocol: "hls",
        audioLanguages: audioLanguages.length > 0 ? audioLanguages : undefined,
        subtitleDelivery:
          subtitles.length > 0
            ? "external"
            : masterSubLanguages.length > 0
              ? "embedded"
              : undefined,
        subtitleLanguages: masterSubLanguages.length > 0 ? masterSubLanguages : undefined,
        headers,
        metadata: { server: activeSlot },
      },
    ],
    subtitles,
    externalIds: { tmdbId: String(tmdbId) },
  };
}

export const vumetoProviderModule: CoreProviderModule = {
  providerId: VUMETO_PROVIDER_ID,
  manifest: vumetoManifest,
  resolve(input, context) {
    return resolveMultiSourceProvider({
      providerId: VUMETO_PROVIDER_ID,
      label: "Vumeto",
      input,
      context,
      supportedMediaKinds: ["movie", "series"],
      unsupportedMessage: "Vumeto only supports movie and series titles",
      requireVerifiedStream: true,
      maxGateProbes: 1,
      resolveGateTimeoutMs: 4_000,
      fetchPayload: () => fetchPayload(input, context),
    });
  },
};
