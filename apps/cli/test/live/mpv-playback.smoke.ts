/**
 * Opt-in mpv decode check: resolve one matrix fixture, then prove mpv decodes it.
 *
 * Usage — one provider per run. Every production provider has a fixture here so
 * the matrix can ask for decode evidence across the whole roster:
 *   bun run test:live:mpv moanatv
 *   bun run test:live:mpv hianime
 *   bun run test:live:mpv youtube
 *
 * Isolated temporary XDG profile (never touches live config/data/cache),
 * headless mpv (`--vo=null --ao=null --frames=30`), 20s deadline. Prints one
 * redacted JSON line: no stream URLs, cookies, or /tmp paths.
 */
import { MPV_PLAYBACK_FIXTURES as FIXTURES } from "./mpv-playback-fixtures";
import {
  buildMpvPlaybackRequest,
  redactedMpvOutput,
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

const fixture = FIXTURES.get(providerId);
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
  const failure = resolveError ? providerSmokeError(resolveError) : null;
  console.log(
    JSON.stringify({
      ...base,
      ...(failure
        ? {
            error: redactedMpvOutput(failure.error ?? ""),
            failureCodes: failure.failureCodes,
            streamCandidates: failure.streamCandidates,
          }
        : null),
      mpv: { ok: false, reason: "nothing resolved to hand to mpv" },
      mpvArgs: [],
      isolatedProfile: true,
    }),
  );
  process.exit(1);
}

const request = { url: stream.url, headers: stream.headers, frames };
const mpv = await verifyStreamPlaysInMpv(request);
const { reportArgs } = buildMpvPlaybackRequest(request);
const ok = base.ok && mpv.ok;
console.log(
  JSON.stringify({
    ...base,
    // After `...base`, whose `ok` means only "a stream resolved". The matrix
    // reads this field and labels the row `evidence: "playback"`, so leaving
    // the resolve-time verdict here promotes a stream mpv could not open.
    ok,
    mpv,
    mpvArgs: reportArgs,
    mpvUrlHost: base.streamHost,
    isolatedProfile: true,
  }),
);
process.exit(ok ? 0 : 1);
