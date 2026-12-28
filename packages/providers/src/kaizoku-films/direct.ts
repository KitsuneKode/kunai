import type { CoreProviderModule } from "@kunai/core";
import type {
  ProviderResolveInput,
  ProviderResolveResult,
  ProviderRuntimeContext,
} from "@kunai/types";
import { z } from "zod";

import { createKaizokuClient, KAIZOKU_API_ORIGIN } from "../kaizoku/client";
import { resolveTmdbCatalogId } from "../shared/catalog-id";
import { firstThenSoon } from "../shared/first-then-soon";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceStreamInput,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import { providerInventorySourceId } from "../shared/source-inventory";
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { fetchVdrkSubtitles } from "../shared/vdrk-subtitles";
import { KAIZOKU_FILMS_PROVIDER_ID, kaizokuFilmsManifest } from "./manifest";

export { KAIZOKU_FILMS_PROVIDER_ID };

/**
 * Which servers to ask, best first. Measured 2026-12-24 over eight titles:
 * Polaris had every one, up to 4K with subtitles, so it is asked alone. The
 * others fill its gaps two at a time, each from its own video host.
 */
const SERVER_ROUNDS = [
  ["polaris"],
  ["neptune", "spica"],
  ["rigel", "hermes"],
  ["asteria", "enceladus"],
] as const;

const kaizoku = createKaizokuClient(KAIZOKU_FILMS_PROVIDER_ID, "Kaizoku Films", 5_000);

const serverAnswerSchema = z.object({
  data: z
    .object({
      sources: z.array(
        z.object({ url: z.string(), type: z.string().nullish(), quality: z.string().nullish() }),
      ),
      subtitles: z.array(z.object({ file: z.string(), label: z.string().nullish() })).nullish(),
    })
    .nullish(),
});

type ServerResult = {
  readonly streams: readonly MultiSourceStreamInput[];
  readonly subtitles: readonly MultiSourceSubtitleInput[];
};

type FilmRequest = {
  readonly tmdbId: number;
  readonly query: string;
  readonly season?: number;
  readonly episode?: number;
};

function filmRequest(input: ProviderResolveInput): FilmRequest | null {
  const tmdbId = resolveTmdbCatalogId(input.title);
  if (!tmdbId) return null;
  if (input.mediaKind === "movie") return { tmdbId, query: "type=movie" };
  const season = input.episode?.season ?? 1;
  const episode = input.episode?.episode ?? 1;
  if (![season, episode].every((value) => Number.isSafeInteger(value) && value >= 1)) return null;
  return { tmdbId, query: `type=tv&season=${season}&episode=${episode}`, season, episode };
}

/** "Auto" and "pulse | 1080p | MULTI" both occur; only a stated size counts. */
function statedQuality(value: string | null | undefined): string | undefined {
  return /\b\d{3,4}p\b/i.exec(value ?? "")?.[0]?.toLowerCase();
}

async function askServer(
  context: ProviderRuntimeContext,
  request: FilmRequest,
  server: string,
): Promise<ServerResult> {
  const body = await kaizoku.json<unknown>(
    context,
    `${KAIZOKU_API_ORIGIN}/api/streams/movies/sources/${request.tmdbId}?${request.query}&provider=${server}`,
    "sources",
  );
  const parsed = serverAnswerSchema.safeParse(body);
  const data = parsed.success ? parsed.data.data : undefined;
  const rows = (data?.sources ?? []).filter((row) => /^https:\/\//i.test(row.url)).slice(0, 4);
  const streams = await Promise.all(
    rows.map(async (row): Promise<MultiSourceStreamInput> => {
      const mp4 = row.type === "mp4";
      const stated = statedQuality(row.quality);
      const playlist =
        mp4 || (stated && rows.length > 1)
          ? undefined
          : await kaizoku.describePlaylist(context, row.url);
      return {
        sourceKey: server,
        sourceLabel: server,
        url: row.url,
        qualityHint: playlist?.qualityHint ?? stated,
        protocol: mp4 ? "mp4" : "hls",
        audioLanguages: playlist?.audioLanguages,
        metadata: { server },
      };
    }),
  );
  const subtitles = (data?.subtitles ?? []).flatMap((row): MultiSourceSubtitleInput[] => {
    const language = normalizeIsoLanguageCode(row.label ?? undefined);
    if (!language || !/^https:\/\//i.test(row.file)) return [];
    return [{ sourceKey: server, url: row.file, language, type: "vtt" }];
  });
  return { streams, subtitles };
}

async function askRound(
  context: ProviderRuntimeContext,
  request: FilmRequest,
  servers: readonly string[],
): Promise<MultiSourceResolvePayload> {
  const [answers, tracks] = await Promise.all([
    firstThenSoon(
      servers.map((server) =>
        askServer(context, request, server).then(
          (value) => ({ value }),
          (reason: unknown) => ({ reason }),
        ),
      ),
      (answer) => "value" in answer && answer.value.streams.length > 0,
    ),
    fetchVdrkSubtitles({
      mediaKind: request.season === undefined ? "movie" : "series",
      tmdbId: request.tmdbId,
      season: request.season,
      episode: request.episode,
      context,
    }),
  ]);
  const results = answers.flatMap((answer) =>
    answer && "value" in answer && answer.value.streams.length > 0 ? [answer.value] : [],
  );
  // When no server of the round had it, a refusal says more than "nothing here".
  if (results.length === 0) {
    for (const answer of answers) if (answer && "reason" in answer) throw answer.reason;
  }
  const own = results.flatMap((result) => result.subtitles);
  const covered = new Set(own.map((row) => row.language));
  const sourceKey = results[0]?.streams[0]?.sourceKey ?? servers[0] ?? KAIZOKU_FILMS_PROVIDER_ID;
  const extra = tracks.flatMap((track): MultiSourceSubtitleInput[] =>
    covered.has(track.language)
      ? []
      : [{ sourceKey, url: track.url, language: track.language, label: track.label, type: "vtt" }],
  );
  return {
    streams: results.flatMap((result) => result.streams),
    subtitles: [...own, ...extra],
    externalIds: { tmdbId: String(request.tmdbId) },
  };
}

async function resolveKaizokuFilms(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<ProviderResolveResult> {
  const request = filmRequest(input);
  const tryRound = (servers: readonly string[]) =>
    resolveMultiSourceProvider({
      providerId: KAIZOKU_FILMS_PROVIDER_ID,
      label: "Kaizoku Films",
      input,
      context,
      supportedMediaKinds: ["movie", "series"],
      unsupportedMessage: "Kaizoku Films only supports films and series",
      requireVerifiedStream: true,
      maxGateProbes: 2,
      resolveGateTimeoutMs: 6_000,
      fetchPayload: async () => (request ? askRound(context, request, servers) : null),
    });

  // A server someone picked is asked first, wherever it stands in the order.
  const isPicked = (servers: readonly string[]) =>
    servers.some(
      (server) =>
        input.preferredSourceId === providerInventorySourceId(KAIZOKU_FILMS_PROVIDER_ID, server),
    );
  const rounds = [...SERVER_ROUNDS].sort((a, b) => Number(isPicked(b)) - Number(isPicked(a)));
  let result = await tryRound(rounds[0] ?? []);
  if (!request) return result;
  for (const servers of rounds.slice(1)) {
    if (result.status === "resolved" || context.signal?.aborted) break;
    result = await tryRound(servers);
  }
  return result;
}

export const kaizokuFilmsProviderModule: CoreProviderModule = {
  providerId: KAIZOKU_FILMS_PROVIDER_ID,
  manifest: kaizokuFilmsManifest,
  resolve: resolveKaizokuFilms,
};
