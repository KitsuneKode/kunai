import type { CoreProviderModule } from "@kunai/core";
import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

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
  timeoutMs: 12_000,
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

/** Scan each attribute once, keeping both fields local to one complete tag. */
export function extractVumetoSessionToken(html: string): string | undefined {
  let cursor = 0;
  while (cursor < html.length) {
    const open = indexOfTagName(html, "meta", cursor);
    if (open < 0) return undefined;
    cursor = open + 5;
    let name: string | undefined;
    let content: string | undefined;
    while (cursor < html.length) {
      const beforeSpace = cursor;
      while (isSpace(html[cursor])) cursor++;
      if (html[cursor] === ">" || html.startsWith("/>", cursor)) {
        if (
          name?.toLowerCase() === "vumeto-session" &&
          content &&
          /^[A-Za-z0-9._~+/=-]{16,256}$/.test(content)
        )
          return content;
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
      }
    }
  }
  return undefined;
}

function embedPathFor(
  input: ProviderResolveInput,
  tmdbId: number,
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
      provider: DEFAULT_PROVIDER_SLOT,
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
    provider: DEFAULT_PROVIDER_SLOT,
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
  const paths = embedPathFor(input, tmdbId);
  if (!paths) return null;

  const embed = await getEmbed(context, paths.embedUrl, "embed", {
    headers: {
      Accept: "text/html",
      Referer: `${VUMETO_SITE_ORIGIN}/`,
      "User-Agent": CHROME_137_USER_AGENT,
    },
  });
  const embedHtml = await readBoundedTextBody(embed.body, undefined, context.signal);
  if (!embedHtml) return null;
  const sessionToken = extractVumetoSessionToken(embedHtml);
  if (!sessionToken) return null;

  const data = await fetchVumetoJson<VumetoResolveResponse>(context, paths.resolveUrl, "resolve", {
    redirect: "error",
    headers: {
      Referer: paths.embedUrl,
      "X-Vumeto-Session": sessionToken,
    },
  });
  const source = data?.sources?.[0];
  const streamUrl = safeHttpsUrl(source?.url, VUMETO_PLAYER_ORIGIN);
  if (!source || !streamUrl) return null;

  const headers = {
    Origin: VUMETO_PLAYER_ORIGIN,
    Referer: paths.embedUrl,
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
      sourceKey: DEFAULT_PROVIDER_SLOT,
      url: href,
      language: lang,
      label: sub.label?.trim() || lang,
      type: sub.format ?? href,
    });
  }

  return {
    streams: [
      {
        sourceKey: DEFAULT_PROVIDER_SLOT,
        sourceLabel: source.label?.trim() || "Astra",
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
        metadata: { server: DEFAULT_PROVIDER_SLOT },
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
