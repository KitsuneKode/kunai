/**
 * Opt-in mpv decode check: resolve one matrix fixture, then prove mpv decodes it.
 *
 * Usage — one provider per run. Every production provider has a fixture here so
 * the matrix can ask for decode evidence across the whole roster:
 *   bun run test:live:mpv vidlink
 *   bun run test:live:mpv hianime
 *   bun run test:live:mpv youtube
 *   bun run test:live:mpv youtube --4k
 *
 * Isolated temporary XDG profile (never touches live config/data/cache),
 * headless mpv (`--vo=null --ao=null --frames=30`), 20s deadline. Prints one
 * redacted JSON line: no stream URLs, cookies, or /tmp paths.
 */
import { isTerminalHlsHttpStatus } from "@/services/playback/hls-manifest-materializer";
import { materializePlaybackMediaForPlayback } from "@/services/playback/playback-media-materializer";

import { MPV_PLAYBACK_FIXTURES as FIXTURES } from "./mpv-playback-fixtures";
import {
  buildMpvPlaybackRequest,
  mpvSmokeDiagnostics,
  verifyStreamPlaysInMpv,
} from "./mpv-playback-verify";
import {
  buildProviderSmokePayload,
  createProviderSmokeProfile,
  providerSmokeError,
  resolveProviderSmokeStream,
} from "./provider-smoke";
import { directSmokeArgs } from "./smoke-argv";

createProviderSmokeProfile("mpv-playback");
const args = directSmokeArgs();
const providerId = (args[0] ?? "vidlink").toLowerCase();
function mpvFrameBudget(): number {
  const frames = Number(process.env.KUNAI_MPV_FRAMES ?? "30");
  if (!Number.isSafeInteger(frames) || frames < 1) throw new RangeError("Invalid KUNAI_MPV_FRAMES");
  return frames;
}

function mpvOnPath(): boolean {
  return Bun.which("mpv") !== null;
}

const frames = mpvFrameBudget();
/** Every film and episode fixture runs at least twenty minutes. */
const SHORTEST_FIXTURE_SECONDS = 15 * 60;

const require4k = args[1] === "--4k";
if (require4k && providerId !== "youtube") throw new Error("--4k requires the YouTube fixture");
const fixture = require4k
  ? {
      mode: "youtube" as const,
      title: {
        id: "youtube:aqz-KE-bpKQ",
        type: "movie" as const,
        name: "Big Buck Bunny 60fps 4K",
        externalIds: { youtubeId: "aqz-KE-bpKQ" },
      },
      season: undefined,
      episode: undefined,
    }
  : FIXTURES.get(providerId);
if (!fixture) {
  console.log(
    JSON.stringify({
      ok: false,
      provider: providerId,
      reason: `mpv-playback supports ${[...FIXTURES.keys()].join(",")}`,
      isolatedProfile: true,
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
      isolatedProfile: true,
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
      isolatedProfile: true,
    }),
  );
  process.exit(1);
}

const language =
  fixture.mode === "anime"
    ? container.config.animeLanguageProfile
    : fixture.mode === "youtube"
      ? container.config.youtubeLanguageProfile
      : fixture.title.type === "movie"
        ? container.config.movieLanguageProfile
        : container.config.seriesLanguageProfile;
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
    qualityPreference: require4k ? "2160p" : undefined,
    audioPreference: language.audio,
    subtitlePreference: language.subtitle,
  },
}).catch((error) => {
  resolveError = error instanceof Error ? error : new Error(String(error));
  return { stream: null, resolveDurationMs: null };
});

const stream = resolved.stream;
const { selectedSubtitleUrl: _subtitle, ...base } = buildProviderSmokePayload({
  provider: providerId,
  title: fixture.title,
  season: fixture.season,
  episode: fixture.episode,
  stream,
  resolveDurationMs: resolved.resolveDurationMs,
});

if (!stream?.url) {
  const failure = resolveError ? providerSmokeError(resolveError) : base;
  console.log(
    JSON.stringify({
      ...base,
      ...mpvSmokeDiagnostics(failure),
      mpv: { ok: false, reason: "nothing resolved to hand to mpv" },
      mpvArgs: [],
      isolatedProfile: true,
    }),
  );
  process.exit(1);
}

if (require4k && !stream.ytdlFormat) throw new Error("No YouTube 4K format resolved");
// Use the same bounded HLS preparation as PlayerServiceImpl. Sending mpv
// a raw master instead can make it open every language and quality first.
const beforePrepare = Date.now();
let refused = false;
const media =
  fixture.mode === "youtube"
    ? { stream, kind: "none", cleanup: async () => {} }
    : await materializePlaybackMediaForPlayback(
        stream,
        (reason, _detail, status) => {
          if (
            reason === "blocked-target" ||
            (reason === "http-error" && isTerminalHlsHttpStatus(status))
          )
            refused = true;
        },
        undefined,
        { audio: language.audio, quality: language.quality },
      );
const prepareDurationMs = Date.now() - beforePrepare;
if (refused) {
  await media.cleanup();
  console.log(
    JSON.stringify({
      ...base,
      ok: false,
      prepareDurationMs,
      error: "Playlist refused before playback",
      isolatedProfile: true,
    }),
  );
  process.exit(1);
}
const request = {
  url: media.stream.url,
  headers: media.stream.headers,
  frames,
  youtube4kFormat: require4k ? stream.ytdlFormat : undefined,
  timeoutMs: require4k ? 60_000 : undefined,
};
const mpv = await verifyStreamPlaysInMpv(request).finally(media.cleanup);
const { reportArgs } = buildMpvPlaybackRequest(request);
// Decoded frames prove a video, not the right one. MoanaTV passed on a
// fifteen second notice.
const mediaSeconds = mpv.ok ? mpv.mediaSeconds : null;
const placeholder =
  fixture.mode !== "youtube" && mediaSeconds !== null && mediaSeconds < SHORTEST_FIXTURE_SECONDS;
const ok = base.ok && mpv.ok && !placeholder;
console.log(
  JSON.stringify({
    ...base,
    ...mpvSmokeDiagnostics(base),
    // After `...base`, whose `ok` means only "a stream resolved". The matrix
    // reads this field and labels the row `evidence: "playback"`, so leaving
    // the resolve-time verdict here promotes a stream mpv could not open.
    ok,
    ...(placeholder
      ? { error: `Sent a ${Math.round(mediaSeconds ?? 0)} s clip, not the title` }
      : null),
    mpv,
    prepareDurationMs,
    requiredFrameSize: require4k ? "3840x2160" : undefined,
    mpvArgs: reportArgs,
    mpvUrlHost: base.streamHost,
    isolatedProfile: true,
  }),
);
process.exit(ok ? 0 : 1);
