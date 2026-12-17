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
  buildMpvPlaybackVerifyArgs,
  redactMpvArgsForLog,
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

const mpvArgs = buildMpvPlaybackVerifyArgs({ url: stream.url, headers: stream.headers, frames });
const mpv = await verifyStreamPlaysInMpv({ url: stream.url, headers: stream.headers, frames });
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
