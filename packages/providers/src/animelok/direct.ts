import type { CoreProviderModule } from "@kunai/core";
import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";
import { z } from "zod";

import { readRavokMedia } from "../piratexplay/direct";
import { resolveAnilistCatalogId } from "../shared/catalog-id";
import { parseHlsMasterMaxHeight, parseHlsMasterAudioRenditions } from "../shared/hls-ladder";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
} from "../shared/multi-source-resolver";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
import { createProviderJsonFetch } from "../shared/provider-json-fetch";
import { normalizeIsoLanguageList } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { ANIMELOK_PROVIDER_ID, animelokManifest } from "./manifest";

const origin = "https://animelok.cc";
const json = createProviderJsonFetch({
  providerId: ANIMELOK_PROVIDER_ID,
  label: "AnimeLok",
  origin,
  userAgent: CHROME_137_USER_AGENT,
  timeoutMs: 5500,
});
const response = z.object({ success: z.literal(true), servers: z.array(z.unknown()) });
const slot = z.object({ source: z.literal("animesalt"), url: z.string() });

async function payload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  const id = resolveAnilistCatalogId(input.title);
  const episode = selectProviderEpisodeNumber(input.episode);
  if (!id || !Number.isSafeInteger(episode) || episode < 1) return null;
  const answer = response.safeParse(
    await json<unknown>(context, origin + "/api/servers?id=" + id + "&ep=" + episode, "servers"),
  );
  if (!answer.success) return null;
  for (const item of answer.data.servers.slice(0, 32)) {
    const row = slot.safeParse(item);
    if (!row.success) continue;
    const hash = /^https:\/\/ravok\.buzz\/video\/([a-f0-9]{16,64})\/?$/i.exec(row.data.url)?.[1];
    if (!hash) continue;
    return ravokPayload(context, hash, origin, ANIMELOK_PROVIDER_ID, "AnimeLok", id);
  }
  return null;
}
export async function ravokPayload(
  context: ProviderRuntimeContext,
  hash: string,
  siteOrigin: string,
  providerId: string,
  label: string,
  id?: string,
): Promise<MultiSourceResolvePayload> {
  const { manifestUrl, master, headers, rawTracks, firstFormat } = await readRavokMedia(
    context,
    hash,
    siteOrigin,
    providerId,
  );
  const height = master ? parseHlsMasterMaxHeight(master) : undefined;
  const languages = master
    ? normalizeIsoLanguageList(
        parseHlsMasterAudioRenditions(master).map((track) => track.language ?? track.name),
      )
    : [];
  const sourceKey = "ravok";
  return {
    externalIds: id ? { anilistId: id } : undefined,
    streams: [
      {
        sourceKey,
        sourceLabel: label + " · Ravok",
        url: manifestUrl,
        protocol: "hls",
        headers,
        qualityHint: height ? String(height) + "p" : undefined,
        audioLanguages: languages,
      },
    ],
    subtitles: rawTracks.map((track) => ({
      sourceKey,
      url: track.url,
      label: track.label,
      language: track.language ?? track.label,
      type: firstFormat === "unknown" ? undefined : firstFormat,
    })),
  };
}
export const animelokProviderModule: CoreProviderModule = {
  providerId: ANIMELOK_PROVIDER_ID,
  manifest: animelokManifest,
  resolve(input, context) {
    return resolveMultiSourceProvider({
      providerId: ANIMELOK_PROVIDER_ID,
      label: "AnimeLok",
      input,
      context,
      supportedMediaKinds: ["anime"],
      unsupportedMessage: "AnimeLok requires anime",
      requireVerifiedStream: true,
      maxGateProbes: 1,
      resolveGateTimeoutMs: 3500,
      fetchPayload: () => payload(input, context),
    });
  },
};
