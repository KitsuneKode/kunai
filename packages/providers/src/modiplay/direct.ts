import type { CoreProviderModule } from "@kunai/core";
import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { resolveTmdbCatalogId } from "../shared/catalog-id";
import {
  inspectPlaybackPlaylist,
  parseHlsMasterMaxHeight,
  parseHlsMasterRenditions,
} from "../shared/hls-ladder";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceStreamInput,
} from "../shared/multi-source-resolver";
import type { ReadPlaylist } from "../shared/playlists-just-read";
import { createDirectProviderResponseFetch } from "../shared/provider-json-fetch";
import { blockedLiteralTargetReason } from "../shared/stream-reachability";
import { createTimeoutSignal } from "../shared/timeout-signal";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { MODIPLAY_PROVIDER_ID, modiplayManifest } from "./manifest";

export { MODIPLAY_PROVIDER_ID };

const MODIPLAY_ORIGIN = "https://rozgarlelo.modiplay.xyz";
const VSEMBED_ORIGIN = "https://vsembed.com";
const MAX_SLOT_CANDIDATES = 4;
const get = createDirectProviderResponseFetch(MODIPLAY_PROVIDER_ID, "ModiPlay", 10_000);

const DIRECT_PLATFORMS = {
  vsembed: { label: "VSEmbed", origin: VSEMBED_ORIGIN, rank: 0 },
  filesunny: { label: "FileSunny", origin: "https://filesunny-play.com", rank: 1 },
  todayfiles: { label: "TodayFiles", origin: "https://todayfiles-play.com", rank: 2 },
} as const;

export type ModiplaySlotPlatform = keyof typeof DIRECT_PLATFORMS;

export interface ModiplaySlot {
  readonly platform: ModiplaySlotPlatform;
  readonly code: string;
  readonly label: string;
  readonly origin: string;
}

function isDirectPlatform(value: string): value is ModiplaySlotPlatform {
  return Object.prototype.hasOwnProperty.call(DIRECT_PLATFORMS, value);
}

function safeHttpsUrl(raw: string | undefined): URL | undefined {
  if (!raw || !URL.canParse(raw)) return undefined;
  const parsed = new URL(raw);
  return parsed.protocol === "https:" &&
    !parsed.username &&
    !parsed.password &&
    !parsed.port &&
    !blockedLiteralTargetReason(parsed.href)
    ? parsed
    : undefined;
}

function embedUrlFor(input: ProviderResolveInput, tmdbId: number): string | undefined {
  if (input.mediaKind === "movie") {
    return `${MODIPLAY_ORIGIN}/embed/tmdb/movie?id=${tmdbId}`;
  }
  const season = input.episode?.season ?? 1;
  const episode = input.episode?.episode ?? 1;
  if (
    !Number.isSafeInteger(season) ||
    !Number.isSafeInteger(episode) ||
    season < 1 ||
    episode < 1
  ) {
    return undefined;
  }
  return `${MODIPLAY_ORIGIN}/embed/tmdb/tv?id=${tmdbId}&s=${season}&e=${episode}`;
}

export function extractModiplaySlots(html: string): readonly ModiplaySlot[] {
  const slots: ModiplaySlot[] = [];
  const seen = new Set<string>();
  const add = (platform: string, code: string) => {
    const normalized = platform.toLowerCase();
    if (!isDirectPlatform(normalized)) return;
    if (!/^[A-Za-z0-9_-]{2,64}$/.test(code)) return;
    const key = `${normalized}:${code}`;
    if (seen.has(key)) return;
    seen.add(key);
    const info = DIRECT_PLATFORMS[normalized];
    slots.push({
      platform: normalized,
      code,
      label: info.label,
      origin: info.origin,
    });
  };

  for (const match of html.matchAll(
    /\/proxy\.php\?p=(vsembed|filesunny|todayfiles)(?:&amp;|&)c=([A-Za-z0-9_-]{2,64})/gi,
  )) {
    add(match[1] ?? "", match[2] ?? "");
  }

  for (const [tag] of html.matchAll(/<[^<>]*>/g)) {
    const platform = /\bdata-platform=["']([a-z]+)["']/i.exec(tag)?.[1];
    if (!platform) continue;
    const codeMatch = /\bdata-code=["']([A-Za-z0-9_-]{2,64})["']/i.exec(tag);
    if (codeMatch?.[1]) add(platform, codeMatch[1]);
  }

  return slots
    .sort(
      (left, right) => DIRECT_PLATFORMS[left.platform].rank - DIRECT_PLATFORMS[right.platform].rank,
    )
    .slice(0, MAX_SLOT_CANDIDATES);
}

export function extractVsembedCode(html: string): string | undefined {
  return extractModiplaySlots(html).find((slot) => slot.platform === "vsembed")?.code;
}

export function extractModiplayMaster(
  html: string,
  expectedOrigin: string = VSEMBED_ORIGIN,
): { readonly masterUrl: string; readonly referer: string } | undefined {
  const unescaped = html.replace(/\\\//g, "/");
  const masterMatch = /https?:\/\/[^"'`\s<>\\]+master\.txt[^"'`\s<>\\]*/.exec(unescaped);
  const master = safeHttpsUrl(masterMatch?.[0]);
  if (!master) return undefined;
  const segRefMatch = /var\s+SEG_REF\s*=\s*"([^"]+)"/.exec(unescaped);
  const segRef = safeHttpsUrl(segRefMatch?.[1]);
  const referer = segRef && segRef.origin === expectedOrigin ? segRef.href : `${expectedOrigin}/`;
  return { masterUrl: master.href, referer };
}

async function resolveSlotCandidate(
  slot: ModiplaySlot,
  embedUrl: string,
  context: ProviderRuntimeContext,
): Promise<MultiSourceStreamInput | null> {
  const proxyUrl = `${MODIPLAY_ORIGIN}/proxy.php?p=${slot.platform}&c=${encodeURIComponent(slot.code)}&noredirect=1`;
  const proxyHtml = await (
    await get(context, proxyUrl, "proxy", {
      headers: {
        Accept: "text/html",
        Referer: embedUrl,
        "User-Agent": CHROME_137_USER_AGENT,
      },
    })
  ).text();
  const extracted = extractModiplayMaster(proxyHtml, slot.origin);
  if (!extracted) return null;

  const headers = {
    Referer: extracted.referer,
    "User-Agent": CHROME_137_USER_AGENT,
  };
  let qualityHint: string | undefined;
  let audioLanguages: readonly string[] | undefined;
  let readMaster: ReadPlaylist | undefined;
  await inspectPlaybackPlaylist(context, {
    masterUrl: extracted.masterUrl,
    headers,
    signal: createTimeoutSignal(context.signal, 6_000),
    onPlaylist: (playlist) => {
      readMaster = playlist;
    },
  });
  if (readMaster) {
    const maxHeight = parseHlsMasterMaxHeight(readMaster.text);
    if (maxHeight) qualityHint = `${maxHeight}p`;
    const renditions = parseHlsMasterRenditions(readMaster.text, readMaster.finalUrl);
    if (renditions.audioLanguages.length > 0) audioLanguages = renditions.audioLanguages;
  }

  return {
    sourceKey: slot.platform,
    sourceLabel: slot.label,
    url: extracted.masterUrl,
    qualityHint,
    protocol: "hls",
    audioLanguages,
    headers,
    metadata: { server: slot.platform },
  };
}

async function fetchPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  const tmdbId = resolveTmdbCatalogId(input.title);
  if (!tmdbId) return null;
  const embedUrl = embedUrlFor(input, tmdbId);
  if (!embedUrl) return null;

  const embedHtml = await (
    await get(context, embedUrl, "embed", {
      headers: { Accept: "text/html", "User-Agent": CHROME_137_USER_AGENT },
    })
  ).text();
  const slots = extractModiplaySlots(embedHtml);
  if (slots.length === 0) return null;

  const settled = await Promise.allSettled(
    slots.map((slot) => resolveSlotCandidate(slot, embedUrl, context)),
  );
  const streams: MultiSourceStreamInput[] = [];
  const seenRequests = new Set<string>();
  const platformCounts = new Map<string, number>();
  let firstError: unknown;
  let anyCleanMiss = false;
  for (const result of settled) {
    if (result.status === "rejected") {
      firstError ??= result.reason;
      continue;
    }
    if (!result.value) {
      anyCleanMiss = true;
      continue;
    }
    const candidate = result.value;
    const requestKey = JSON.stringify([candidate.url, candidate.headers?.Referer]);
    if (seenRequests.has(requestKey)) continue;
    seenRequests.add(requestKey);
    const seen = (platformCounts.get(candidate.sourceKey) ?? 0) + 1;
    platformCounts.set(candidate.sourceKey, seen);
    streams.push(
      seen === 1
        ? candidate
        : {
            ...candidate,
            sourceKey: `${candidate.sourceKey}-${seen}`,
            sourceLabel: `${candidate.sourceLabel ?? candidate.sourceKey} #${seen}`,
          },
    );
  }
  if (streams.length === 0) {
    if (!anyCleanMiss && firstError !== undefined) throw firstError;
    return null;
  }

  return {
    streams,
    externalIds: { tmdbId: String(tmdbId) },
  };
}

export const modiplayProviderModule: CoreProviderModule = {
  providerId: MODIPLAY_PROVIDER_ID,
  manifest: modiplayManifest,
  resolve(input, context) {
    return resolveMultiSourceProvider({
      providerId: MODIPLAY_PROVIDER_ID,
      label: "ModiPlay",
      input,
      context,
      supportedMediaKinds: ["movie", "series"],
      unsupportedMessage: "ModiPlay only supports movie and series titles",
      requireVerifiedStream: true,
      minimumVodSeconds: 30,
      maxGateProbes: 4,
      resolveGateTimeoutMs: 8_000,
      fetchPayload: () => fetchPayload(input, context),
    });
  },
};
