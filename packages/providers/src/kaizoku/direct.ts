import type { CoreProviderModule } from "@kunai/core";
import type {
  ProviderResolveInput,
  ProviderResolveResult,
  ProviderRuntimeContext,
} from "@kunai/types";
import { z } from "zod";

import { resolveAnimeAudioIntent } from "../shared/anime-audio-intent";
import { resolveAnilistCatalogId } from "../shared/catalog-id";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { createKaizokuClient, KAIZOKU_API_ORIGIN } from "./client";
import { KAIZOKU_PROVIDER_ID, kaizokuManifest } from "./manifest";

export { KAIZOKU_PROVIDER_ID };

/** Servers tried for one episode before the app moves to another source. */
const MAX_SERVERS = 3;

const kaizoku = createKaizokuClient(KAIZOKU_PROVIDER_ID, "Kaizoku", 8_000);

const sourceAnswerSchema = z.object({
  success: z.boolean(),
  alias: z.string().optional(),
  attempt: z.string().optional(),
  data: z
    .object({
      sources: z.array(z.object({ url: z.string(), type: z.string().nullish() })),
      subtitles: z
        .array(
          z.object({
            url: z.string(),
            lang: z.string().nullish(),
            label: z.string().nullish(),
            isDefault: z.boolean().nullish(),
          }),
        )
        .nullish(),
    })
    .nullish(),
});

type SourceAnswer = z.infer<typeof sourceAnswerSchema>;
type SubtitleRow = NonNullable<NonNullable<SourceAnswer["data"]>["subtitles"]>[number];

/** The site plays one address through a proxy whose last path segment is base64 JSON. */
function proxiedAddress(url: string): string {
  const token = (URL.canParse(url) ? new URL(url).pathname : "").split("/").pop() ?? "";
  try {
    const decoded = Buffer.from(token.replace(/\.[a-z0-9]+$/i, ""), "base64url").toString("utf8");
    const parsed = z.object({ url: z.string() }).safeParse(JSON.parse(decoded));
    return parsed.success ? parsed.data.url : url;
  } catch {
    return url;
  }
}

/** `…/eng_3.ass` and `…/subtitles/por-4.vtt` name the language when the row does not. */
export function kaizokuSubtitleLanguage(row: SubtitleRow): string | undefined {
  const fromFile = /[/_]([a-z]{3})[-_]\d+\.(?:ass|srt|vtt)$/i.exec(proxiedAddress(row.url))?.[1];
  for (const value of [fromFile, row.lang, row.label]) {
    if (!value || /^unknown$/i.test(value)) continue;
    const language = normalizeIsoLanguageCode(value);
    if (language) return language;
  }
  return undefined;
}

function subtitleType(url: string): string {
  return /\.(ass|srt|vtt)$/i.exec(new URL(url).pathname)?.[1]?.toLowerCase() ?? "vtt";
}

function collectSubtitles(
  rows: readonly SubtitleRow[],
  sourceKey: string,
): MultiSourceSubtitleInput[] {
  const usable = rows.filter((row) => URL.canParse(row.url));
  // The default row is the full translation; its siblings are often signs only.
  usable.sort((a, b) => Number(b.isDefault ?? false) - Number(a.isDefault ?? false));
  return usable.flatMap((row) => {
    const language = kaizokuSubtitleLanguage(row);
    if (!language) return [];
    const label = row.label && !/^unknown$/i.test(row.label) ? row.label : undefined;
    return [{ sourceKey, url: row.url, language, label, type: subtitleType(row.url) }];
  });
}

function isConnectionReset(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ("code" in error && error.code === "ECONNRESET") return true;
  return /ECONNRESET|socket hang up/i.test(error.message);
}

async function askForServer(
  context: ProviderRuntimeContext,
  anilistId: string,
  request: { readonly episode: number; readonly audio: "sub" | "dub"; readonly failed?: string },
): Promise<SourceAnswer | null> {
  const url = `${KAIZOKU_API_ORIGIN}/api/streams/anime/sources/${anilistId}/resolve?sourceResponse=json`;
  const init = {
    method: "POST",
    body: JSON.stringify(request),
    headers: { "Content-Type": "application/json" },
  } as const;
  let body: unknown;
  try {
    body = await kaizoku.json<unknown>(context, url, "sources", init);
  } catch (error) {
    // `POST` is not retried automatically after TLS handshake; Kaizoku's
    // `/resolve` is a read-only lookup and frequently hits ECONNRESET.
    if (context.signal?.aborted || !isConnectionReset(error)) throw error;
    body = await kaizoku.json<unknown>(context, url, "sources", init);
  }
  const parsed = sourceAnswerSchema.safeParse(body);
  return parsed.success && parsed.data.success ? parsed.data : null;
}

async function describeServer(
  context: ProviderRuntimeContext,
  answer: SourceAnswer,
  audio: "sub" | "dub",
  anilistId: string,
): Promise<MultiSourceResolvePayload | null> {
  const source = answer.data?.sources.find((row) => /^https:\/\//i.test(row.url));
  if (!source) return null;
  const alias = answer.alias ?? "main";
  const sourceKey = `${audio}-${alias}`;
  const mp4 = source.type === "mp4";
  const playlist = mp4 ? undefined : await kaizoku.describePlaylist(context, source.url);
  const audioLanguages = playlist?.audioLanguages ?? [];
  const subtitles = collectSubtitles(answer.data?.subtitles ?? [], sourceKey);
  const subtitleLanguages = [
    ...new Set(subtitles.flatMap((row) => (row.language ? [row.language] : []))),
  ];
  return {
    streams: [
      {
        sourceKey,
        sourceLabel: `${audio === "dub" ? "Dub" : "Sub"} ${alias}`,
        url: source.url,
        qualityHint: playlist?.qualityHint,
        protocol: mp4 ? "mp4" : "hls",
        audioLanguages:
          audioLanguages.length > 0 ? audioLanguages : [audio === "dub" ? "en" : "ja"],
        presentation: audio,
        subtitleDelivery: subtitles.length > 0 ? "external" : undefined,
        subtitleLanguages,
        metadata: { audioMode: audio, server: alias },
      },
    ],
    subtitles,
    externalIds: { anilistId },
  };
}

async function resolveKaizoku(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<ProviderResolveResult> {
  const anilistId = resolveAnilistCatalogId(input.title);
  const { catalogMode: audio } = resolveAnimeAudioIntent(
    input.preferredAudioLanguage ?? input.preferredPresentation ?? "original",
  );
  let failed: string | undefined;

  const tryNextServer = () => {
    let answered = false;
    const result = resolveMultiSourceProvider({
      providerId: KAIZOKU_PROVIDER_ID,
      label: "Kaizoku",
      input,
      context,
      supportedMediaKinds: ["anime"],
      unsupportedMessage: "Kaizoku only supports anime",
      requireVerifiedStream: true,
      maxGateProbes: 1,
      resolveGateTimeoutMs: 8_000,
      fetchPayload: async () => {
        if (!anilistId) return null;
        const answer = await askForServer(context, anilistId, {
          episode: selectProviderEpisodeNumber(input.episode),
          audio,
          failed,
        });
        if (!answer) return null;
        answered = Boolean(answer.attempt);
        failed = answer.attempt;
        return describeServer(context, answer, audio, anilistId);
      },
    });
    return result.then((value) => ({ value, hasNext: answered }));
  };

  let attempt = await tryNextServer();
  for (let server = 1; server < MAX_SERVERS; server += 1) {
    if (attempt.value.status === "resolved" || !attempt.hasNext) break;
    const next = await tryNextServer();
    // Someone who left is told so, not that the last server had nothing.
    if (context.signal?.aborted) return next.value;
    // Running out of servers says less than why the last real one was refused.
    if (!next.hasNext && next.value.status !== "resolved") break;
    attempt = next;
  }
  return attempt.value;
}

export const kaizokuProviderModule: CoreProviderModule = {
  providerId: KAIZOKU_PROVIDER_ID,
  manifest: kaizokuManifest,
  resolve: resolveKaizoku,
};
