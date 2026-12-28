/**
 * Plays many titles, to say how often a title someone picks will really start.
 * `providers:check` plays one title per source, which cannot tell a source with
 * everything from a source with a few hits.
 *
 *   bun run providers:sweep app          as the app does it: defaults, with fallback
 *   bun run providers:sweep              every film, series and anime source alone
 *   bun run providers:sweep anime        one lane
 *   bun run providers:sweep vidlink movy some sources
 *
 * A title counts only when mpv shows frames and the file is about as long as
 * the title: some sites answer every request with the same short notice clip.
 */
import { startupWindow, playerBudget, remainingStartupMs } from "@/app/playback/startup-window";
import type { TitleInfo } from "@/domain/types";
import { isTerminalHlsHttpStatus } from "@/services/playback/hls-manifest-materializer";
import { PROVIDER_ROSTER } from "@kunai/providers/roster";

import { FLOOR, sweepScores } from "./provider-check-report";

const AT_ONCE = 3;
const TITLES_AT_ONCE = 2;
const PLAY_DEADLINE_MS = 30_000;
const APP_DEADLINE_MS = 60_000;
const APP_RETRIES = 2;
/** Stands for the whole app instead of one source. */
const APP = "app";

type SweepTitle = {
  readonly title: TitleInfo;
  readonly season?: number;
  readonly episode?: number;
  /** Shorter than this is not the title. */
  readonly minutes: number;
};

const movie = (id: string, name: string, year: string, minutes: number): SweepTitle => ({
  title: { id, type: "movie", name, year },
  minutes,
});
const series = (
  id: string,
  name: string,
  year: string,
  season: number,
  episode: number,
): SweepTitle => ({
  title: { id, type: "series", name, year },
  season,
  episode,
  minutes: 15,
});
const anime = (id: string, name: string, year: string, episode = 1): SweepTitle => ({
  title: {
    id: `anilist:${id}`,
    type: "series",
    name,
    year,
    externalIds: { anilistId: id },
  },
  season: 1,
  episode,
  minutes: 15,
});

/** New and old, English and not, hits and quieter ones. */
const TITLES = {
  series: [
    movie("438631", "Dune", "2021", 120),
    movie("872585", "Oppenheimer", "2023", 150),
    movie("496243", "Parasite", "2019", 110),
    movie("289", "Casablanca", "1943", 80),
    movie("129", "Spirited Away", "2001", 100),
    movie("582", "The Lives of Others", "2006", 110),
    series("1396", "Breaking Bad", "2008", 1, 1),
    series("1399", "Game of Thrones", "2011", 8, 3),
    series("95396", "Severance", "2022", 2, 1),
    series("71446", "Money Heist", "2017", 1, 1),
    series("2316", "The Office", "2005", 5, 14),
    series("70523", "Dark", "2017", 3, 8),
  ],
  anime: [
    anime("21", "One Piece", "1999", 1000),
    anime("20", "Naruto", "2002"),
    anime("154587", "Frieren: Beyond Journey's End", "2023"),
    anime("16498", "Attack on Titan", "2013"),
    anime("101922", "Demon Slayer: Kimetsu no Yaiba", "2019", 19),
    anime("1", "Cowboy Bebop", "1998", 5),
    anime("5114", "Fullmetal Alchemist: Brotherhood", "2009", 30),
    anime("140960", "Spy x Family", "2022"),
    anime("1535", "Death Note", "2006", 25),
    anime("151807", "Solo Leveling", "2024"),
    anime("457", "Mushi-Shi", "2005"),
    anime("20954", "A Silent Voice", "2016"),
  ],
} as const satisfies Record<"series" | "anime", readonly SweepTitle[]>;

type Answer = {
  readonly source: string;
  readonly title: string;
  /** Which source the app ended up with. */
  readonly from?: string;
  readonly plays: boolean;
  readonly waitMs?: number;
  /** The part of the wait that was the video loading, after a stream was found. */
  readonly loadMs?: number;
  readonly tries?: number;
  readonly problem?: string;
};

/** `id` is one source, or `app` for whatever the app would end up playing. */
async function sweepSource(id: string, lane: keyof typeof TITLES): Promise<void> {
  const { createProviderSmokeProfile, providerSmokeError, resolveProviderSmokeStream } =
    await import("./provider-smoke");
  const { verifyStreamPlaysInMpv } = await import("./mpv-playback-verify");
  const { materializePlaybackMediaForPlayback } =
    await import("@/services/playback/playback-media-materializer");
  createProviderSmokeProfile(`sweep-${id}`);
  const { createContainer } = await import("@/container");
  const container = await createContainer({ debug: false });
  const profileFor = (title: TitleInfo) => {
    if (lane === "anime") return container.config.animeLanguageProfile;
    return title.type === "movie"
      ? container.config.movieLanguageProfile
      : container.config.seriesLanguageProfile;
  };

  const resolveAsTheApp = async (
    title: TitleInfo,
    season: number,
    episode: number,
    dead: readonly string[],
    failed: readonly string[],
    signal: AbortSignal,
  ) => {
    const languages = profileFor(title);
    const output = await container.playbackResolveWork.resolve(
      {
        title,
        episode: { season, episode },
        mode: lane,
        providerId: lane === "anime" ? container.config.animeProvider : container.config.provider,
        audioPreference: languages.audio,
        subtitlePreference: languages.subtitle,
        qualityPreference: languages.quality,
        startupPriority: container.config.startupPriority,
        recoveryMode: container.config.recoveryMode,
        signal,
        failedStartupProviders: failed,
        blockedStreamUrls: dead,
      },
      { intentKind: "playback", budgetLane: "user-blocking" },
    );
    return { stream: output.stream, from: output.providerId };
  };

  /** `dead` are streams that did not start: the app skips those and asks again. */
  const play = async (
    wanted: SweepTitle,
    startedAt = Date.now(),
    dead: readonly string[] = [],
    failed: readonly string[] = [],
    window = id === APP
      ? startupWindow(container.config.startupPriority, container.config.recoveryMode)
      : undefined,
  ): Promise<Answer> => {
    const { title, season, episode, minutes } = wanted;
    const row = { source: id, title: title.name };
    const languages = profileFor(title);
    const left = () => (window ? remainingStartupMs(window) : APP_DEADLINE_MS);
    const signal = AbortSignal.timeout(left());
    try {
      const resolved =
        id === APP
          ? await resolveAsTheApp(title, season ?? 1, episode ?? 1, dead, failed, signal)
          : await resolveProviderSmokeStream({
              container,
              providerId: id,
              mode: lane,
              request: {
                title,
                episode: { season: season ?? 1, episode: episode ?? 1 },
                audioPreference: languages.audio,
                subtitlePreference: languages.subtitle,
                qualityPreference: languages.quality,
              },
            });
      const { stream } = resolved;
      const from = "from" in resolved ? resolved.from : undefined;
      if (!stream?.url) return { ...row, plays: false, problem: "no stream" };
      let refused = false;
      const media = await materializePlaybackMediaForPlayback(
        stream,
        (reason, _detail, status) => {
          if (
            reason === "blocked-target" ||
            (reason === "http-error" && isTerminalHlsHttpStatus(status))
          )
            refused = true;
        },
        signal,
        {
          audio: languages.audio,
          quality: languages.quality,
        },
      );
      const openedAt = Date.now();
      const retry = () =>
        play(wanted, startedAt, [...dead, stream.url], from ? [...failed, from] : failed, window);
      const canRetry = () => id === APP && dead.length < APP_RETRIES && left() >= 2000;
      if (refused || signal.aborted) {
        await media.cleanup();
        if (canRetry()) return await retry();
        return {
          ...row,
          from,
          plays: false,
          problem: refused ? "playlist refused" : "startup deadline",
        };
      }
      const shown = await verifyStreamPlaysInMpv({
        url: media.stream.url,
        headers: media.stream.headers,
        frames: 10,
        timeoutMs: window ? playerBudget(window).noProgressMs : PLAY_DEADLINE_MS,
      }).finally(media.cleanup);
      if (!shown.ok && canRetry()) {
        return await retry();
      }
      if (!shown.ok) {
        return { ...row, from, plays: false, problem: `no picture: ${shown.reason}` };
      }
      if (shown.mediaSeconds !== null && shown.mediaSeconds < minutes * 60) {
        if (canRetry()) return await retry();
        const problem = `only ${Math.round(shown.mediaSeconds)} s long`;
        return { ...row, from, plays: false, problem };
      }
      if (shown.timeToFirstFrameMs === null)
        return { ...row, from, plays: false, problem: "no first-frame timing" };
      const loadMs = shown.timeToFirstFrameMs;
      const waitMs = openedAt - startedAt + loadMs;
      return { ...row, from, plays: true, waitMs, loadMs, tries: dead.length + 1 };
    } catch (error) {
      if (signal.aborted) return { ...row, plays: false, problem: "startup deadline" };
      const failure = providerSmokeError(error);
      const problem = failure.failureMessages?.[0] ?? failure.error;
      return { ...row, plays: false, problem: problem?.split("\n")[0] };
    }
  };

  const queue = [...TITLES[lane]];
  await Promise.all(
    Array.from({ length: id === APP ? 1 : TITLES_AT_ONCE }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        console.log(`SWEEP ${JSON.stringify(await play(next))}`);
      }
    }),
  );
}

function readAnswer(line: string): Answer | null {
  if (!line.startsWith("SWEEP ")) return null;
  // SAFETY: printed by `sweepSource` above, in this same file.
  return JSON.parse(line.slice(6)) as Answer;
}

function report(lane: SweepLane, sources: readonly string[], answers: readonly Answer[]): string {
  const titles = TITLES[lane].map(({ title }) => title.name);
  const of = (source: string, title: string) =>
    answers.find((row) => row.source === source && row.title === title);
  const lines = [`${lane}: ${titles.length} titles`];
  for (const source of sources) {
    const played = titles.map((title) => of(source, title)).filter((row) => row?.plays);
    const waits = played.map((row) => row?.waitMs ?? 0).sort((a, b) => a - b);
    const typical = waits[Math.floor(waits.length / 2)];
    lines.push(
      `  ${source.padEnd(13)} ${String(played.length).padStart(2)}/${titles.length}` +
        (typical === undefined ? "" : `  usually ${(typical / 1_000).toFixed(1)} s`),
    );
    for (const title of titles) {
      const row = of(source, title);
      if (row?.plays && source === APP) {
        const again = row.tries === 1 ? "" : `, try ${row.tries}`;
        const seconds = ((row.waitMs ?? 0) / 1_000).toFixed(1);
        const loading = ((row.loadMs ?? 0) / 1_000).toFixed(1);
        lines.push(
          `      ${title}: ${seconds} s from ${row.from}, ${loading} s of it loading${again}`,
        );
      }
      if (!row?.plays) lines.push(`      ${title}: ${row?.problem ?? "no answer"}`);
    }
  }
  const covered = titles.map(
    (title) => sources.filter((source) => of(source, title)?.plays).length,
  );
  lines.push(
    `  Played somewhere: ${covered.filter((count) => count > 0).length}/${titles.length}. ` +
      `Fewest sources for a title: ${Math.min(...covered)}.`,
  );
  return lines.join("\n");
}

/** YouTube has no list of titles to compare; `test:live:youtube` covers it. */
const SOURCES = PROVIDER_ROSTER.flatMap(({ id, lane }) =>
  lane === "youtube" ? [] : [{ id, lane }],
);
type SweepLane = keyof typeof TITLES;
const [mode, wantedId, wantedLane] = process.argv.slice(2);
if (mode === "--one") {
  const lane = (["series", "anime"] as const).find((name) => name === wantedLane);
  if (!wantedId || !lane) throw new Error("--one needs a source and a lane");
  await sweepSource(wantedId, lane);
  process.exit(0);
}

const wanted = new Set(process.argv.slice(2));
const jobs: { readonly id: string; readonly lane: SweepLane }[] = wanted.has(APP)
  ? [
      { id: APP, lane: "series" },
      { id: APP, lane: "anime" },
    ]
  : SOURCES.filter(({ id, lane }) => wanted.size === 0 || wanted.has(id) || wanted.has(lane));
if (!jobs.length) {
  console.error("No matching providers");
  process.exit(2);
}
const answers = new Map<(typeof jobs)[number], readonly Answer[]>();
const queue = [...jobs];
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const child = Bun.spawn(["bun", import.meta.path, "--one", job.id, job.lane], {
        stdout: "pipe",
        stderr: "ignore",
      });
      const output = await new Response(child.stdout).text();
      const rows = output.split("\n").flatMap((line) => readAnswer(line) ?? []);
      const expected = TITLES[job.lane];
      const seen = new Set(rows.filter((row) => row.source === job.id).map((row) => row.title));
      if (
        (await child.exited) !== 0 ||
        rows.length !== expected.length ||
        expected.some(({ title }) => !seen.has(title.name))
      ) {
        console.error("Incomplete playback run for " + job.id);
        process.exitCode = 1;
      }
      answers.set(
        job,
        rows.filter((row) => row.source === job.id),
      );
    }
  }),
);
for (const lane of ["series", "anime"] as const) {
  const ofLane = jobs.filter((job) => job.lane === lane);
  if (ofLane.length === 0) continue;
  const sources = ofLane.map(({ id }) => id);
  const rows = ofLane.flatMap((job) => answers.get(job) ?? []);
  console.log(report(lane, sources, rows));
  const titles = TITLES[lane].map(({ title }) => title);
  const budget = startupWindow("balanced", "guided", 0);
  if (!budget) throw new Error("No Balanced startup budget configured");
  const limitMs = budget.until;
  const scores = sweepScores(lane, sources, titles, rows, limitMs);
  if (wanted.has(APP)) {
    const started = scores[0]?.starts ?? 0;
    console.log(lane + " automatic starts within budget: " + started + "/" + titles.length);
    if (started !== titles.length) process.exitCode = 1;
  } else {
    const qualified = scores.filter((score) => score.qualified).map((score) => score.id);
    console.log(
      lane + " qualified within budget: " + qualified.length + " (" + qualified.join(", ") + ")",
    );
    if ((wanted.size === 0 || wanted.has(lane)) && qualified.length < FLOOR[lane]) {
      console.error("Need " + FLOOR[lane] + " qualified " + lane + " providers.");
      process.exitCode = 1;
    }
  }
}
