/**
 * Opt-in mpv decode check: resolve one matrix fixture, then prove mpv decodes it.
 *
 * Usage — one provider per run. Every production provider has a fixture here so
 * the matrix can ask for decode evidence across the whole roster:
 *   bun run test:live:mpv videasy
 *   bun run test:live:mpv hianime
 *   bun run test:live:mpv youtube
 *
 * Isolated temporary XDG profile (never touches live config/data/cache),
 * headless mpv (`--vo=null --ao=null --frames=30`), 20s deadline. Prints one
 * redacted JSON line: no stream URLs, cookies, or /tmp paths.
 */
import type { TitleInfo } from "@/domain/types";

import {
  buildMpvPlaybackVerifyArgs,
  redactMpvArgsForLog,
  createMpvVerifyIpcPath,
  verifyStreamPlaysInMpv,
} from "./mpv-playback-verify";
import {
  buildProviderSmokePayload,
  createProviderSmokeProfile,
  providerSmokeError,
  providerSmokeProfilePayload,
  resolveProviderSmokeStream,
} from "./provider-smoke";
import { directSmokeArgs } from "./smoke-argv";

const profile = createProviderSmokeProfile("mpv-playback");
const args = directSmokeArgs();
const providerId = (args[0] ?? "vidlink").toLowerCase();
function mpvFrameBudget(): number {
  return Number(process.env.KUNAI_MPV_FRAMES ?? "30") || 30;
}

function mpvOnPath(): boolean {
  return Bun.which("mpv") !== null;
}

const frames = mpvFrameBudget();

type MpvFixture = {
  title: TitleInfo;
  mode: "series" | "anime" | "youtube";
  season?: number;
  episode?: number;
};

const FIXTURES = new Map<string, MpvFixture>([
  [
    "videasy",
    {
      title: { id: "299167", type: "series", name: "Dutton Ranch" },
      mode: "series",
      season: 1,
      episode: 1,
    },
  ],
  [
    "rivestream",
    {
      title: { id: "1396", type: "series", name: "Breaking Bad" },
      mode: "series",
      season: 1,
      episode: 1,
    },
  ],
  [
    "vidlink",
    {
      title: { id: "27205", type: "movie", name: "Inception" },
      mode: "series",
    },
  ],
  [
    "vidrock",
    {
      title: { id: "550", type: "movie", name: "Fight Club" },
      mode: "series",
    },
  ],
  [
    "movy",
    {
      title: { id: "550", type: "movie", name: "Fight Club" },
      mode: "series",
    },
  ],
  [
    "vidbolt",
    {
      title: { id: "550", type: "movie", name: "Fight Club" },
      mode: "series",
    },
  ],
  [
    "filesun",
    {
      title: { id: "550", type: "movie", name: "Fight Club", year: "1999" },
      mode: "series",
    },
  ],
  [
    "hianime",
    {
      title: { id: "naruto-1335", type: "series", name: "Naruto", isAnime: true },
      mode: "anime",
      season: 1,
      episode: 2,
    },
  ],
  [
    "miruro",
    {
      title: {
        id: "anilist:21",
        type: "series",
        name: "One Piece",
        isAnime: true,
        externalIds: { anilistId: "21" },
      },
      mode: "anime",
      season: 1,
      episode: 1159,
    },
  ],
  [
    "animegg",
    {
      title: { id: "animegg:naruto", type: "series", name: "Naruto", isAnime: true },
      mode: "anime",
      season: 1,
      episode: 2,
    },
  ],
  [
    "kickassanime",
    {
      title: { id: "kickassanime:naruto", type: "series", name: "Naruto", isAnime: true },
      mode: "anime",
      season: 1,
      episode: 2,
    },
  ],
  [
    "anilight",
    {
      title: {
        id: "anilist:21",
        type: "series",
        name: "One Piece",
        isAnime: true,
        externalIds: { anilistId: "21" },
      },
      mode: "anime",
      season: 1,
      episode: 2,
    },
  ],
  [
    "anidap",
    {
      title: {
        id: "anilist:21",
        type: "series",
        name: "One Piece",
        isAnime: true,
        externalIds: { anilistId: "21" },
      },
      mode: "anime",
      season: 1,
      episode: 2,
    },
  ],
  [
    "animeparadise",
    {
      title: {
        id: "anilist:154587",
        type: "series",
        name: "Frieren: Beyond Journey’s End",
        year: "2023",
        isAnime: true,
        externalIds: { anilistId: "154587" },
      },
      mode: "anime",
      season: 1,
      episode: 2,
    },
  ],
  [
    "allanime",
    {
      title: {
        id: "SJms742bSTrcyJZay",
        type: "series",
        name: "Kimetsu no Yaiba",
        isAnime: true,
      },
      mode: "anime",
      season: 1,
      episode: 2,
    },
  ],
  [
    "youtube",
    {
      title: {
        id: "youtube:jNQXAC9IVRw",
        type: "movie",
        name: "Me at the zoo",
        externalIds: { youtubeId: "jNQXAC9IVRw" },
      },
      mode: "youtube",
    },
  ],
]);

const fixture = FIXTURES.get(providerId);
if (!fixture) {
  console.log(
    JSON.stringify({
      ok: false,
      provider: providerId,
      reason: `mpv-playback supports ${[...FIXTURES.keys()].join(",")}`,
      ...providerSmokeProfilePayload(profile),
    }),
  );
  process.exit(1);
}

if (!mpvOnPath()) {
  console.log(
    JSON.stringify({
      ok: true,
      skipped: true,
      provider: providerId,
      reason: "mpv missing on PATH",
      ...providerSmokeProfilePayload(profile),
    }),
  );
  process.exit(0);
}

const { createContainer } = await import("@/container");
const container = await createContainer({ debug: true });
if (!container.providerRegistry.get(providerId)) {
  console.log(
    JSON.stringify({
      ok: false,
      provider: providerId,
      reason: `missing_${providerId}`,
      ...providerSmokeProfilePayload(profile),
    }),
  );
  process.exit(1);
}

let resolveError: Error | null = null;
const resolved = await resolveProviderSmokeStream({
  container,
  providerId,
  mode: fixture.mode,
  request: {
    title: fixture.title,
    ...(fixture.season && fixture.episode
      ? { episode: { season: fixture.season, episode: fixture.episode } }
      : null),
    audioPreference: container.config.seriesLanguageProfile.audio,
    subtitlePreference: container.config.seriesLanguageProfile.subtitle,
  },
}).catch((error) => {
  resolveError = error instanceof Error ? error : new Error(String(error));
  return { stream: null, resolveDurationMs: null };
});

const stream = resolved.stream;
const base = buildProviderSmokePayload({
  provider: providerId,
  title: fixture.title,
  season: fixture.season,
  episode: fixture.episode,
  stream,
  resolveDurationMs: resolved.resolveDurationMs,
});

if (!stream?.url) {
  console.log(
    JSON.stringify({
      ...base,
      ...(resolveError ? providerSmokeError(resolveError) : null),
      mpv: { ok: false, reason: "nothing resolved to hand to mpv" },
      mpvArgs: [],
      ...providerSmokeProfilePayload(profile),
    }),
  );
  process.exit(1);
}

const postSeekFrames = 8;
const ipcPath = createMpvVerifyIpcPath();
const subtitleUrls = [
  ...(stream.subtitle ? [stream.subtitle] : []),
  ...(stream.subtitleList ?? [])
    .filter((track) => track.sourceKind !== "embedded")
    .map((track) => track.url),
].filter((url, index, urls) => url.trim() && urls.indexOf(url) === index);
const verifyInput = {
  url: stream.url,
  headers: stream.headers,
  frames,
  seekFraction: 0.5,
  postSeekFrames,
  ipcPath,
  subtitles: subtitleUrls,
};
const mpvArgs = buildMpvPlaybackVerifyArgs({
  ...verifyInput,
  frameBudget: frames + postSeekFrames,
});
const mpv = await verifyStreamPlaysInMpv(verifyInput);
// Never log credential material: Cookie / signature values stay in the spawned
// argv only. The report carries the redacted shape for review.
const redactedMpvArgs = redactMpvArgsForLog(mpvArgs);
const ok = base.ok && mpv.ok;
console.log(
  JSON.stringify({
    ...base,
    // After `...base`, whose `ok` means only "a stream resolved". The matrix
    // reads this field and labels the row `evidence: "playback"`, so leaving
    // the resolve-time verdict here promotes a stream mpv could not open.
    ok,
    mpv,
    mpvArgs: redactedMpvArgs.slice(0, -2),
    mpvUrlHost: base.streamHost,
    ...providerSmokeProfilePayload(profile),
  }),
);
process.exit(ok ? 0 : 1);
