import { expect, test } from "bun:test";

import { needsMpvNetworkPreflight } from "@/infra/player/mpv-playback-url";
import {
  buildMpvArgs,
  collectAdditionalSubtitleTracks,
  collectLaunchSubtitleFiles,
  describeSubtitleTrackForMpv,
  isLocalHlsManifestPlaybackUrl,
  shouldAbortLaunchForDefinitivePreflight,
  shouldApplyStartAtSeek,
} from "@/mpv";

test("isLocalHlsManifestPlaybackUrl detects materialized playlists", () => {
  expect(isLocalHlsManifestPlaybackUrl("/tmp/kunai-hls/playlist.m3u8")).toBe(true);
  expect(isLocalHlsManifestPlaybackUrl("https://cdn.example/master.m3u8")).toBe(false);
});

test("buildMpvArgs whitelists HTTPS for local materialized HLS playlists", () => {
  const args = buildMpvArgs(
    {
      url: "/tmp/kunai-hls/playlist.m3u8",
      urlKind: "local",
      headers: { referer: "https://www.cineplay.to/" },
      subtitle: null,
      displayTitle: "Study Group",
    },
    "/tmp/kunai-test.sock",
  );

  // `--demuxer-lavf-o` is single-valued, so the whitelist has to share one value
  // with the reconnect ladder instead of being pushed as a second option that
  // replaces it. Emitting it alone silently dropped every reconnect hint.
  const lavf = args.filter((arg) => arg.startsWith("--demuxer-lavf-o="));
  expect(lavf).toHaveLength(1);
  expect(lavf[0]).toContain("protocol_whitelist=[file,tcp,tls,https,http,crypto,data]");
  expect(lavf[0]).toContain("reconnect=1");
});

test("buildMpvArgs attaches full subtitle inventory during initial launch", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/master.m3u8",
      headers: { referer: "https://www.vidking.net/", "user-agent": "Mozilla/5.0" },
      subtitle: "/owned/en.srt",
      localSubtitlePaths: new Set(["/owned/en.srt", "/owned/ar.srt", "/owned/fr.srt"]),
      subtitleTracks: [
        { url: "/owned/ar.srt", language: "ar" },
        { url: "/owned/fr.srt", language: "fr" },
        { url: "/owned/en.srt", language: "en" },
      ],
      displayTitle: "Friends - S01E03",
    },
    "/tmp/kunai-test.sock",
  );

  expect(args).toContain("--ytdl=no");
  expect(args).toContain("--keep-open=no");
  expect(args).toContain("--idle=no");
  expect(args).toContain("--force-window=yes");
  expect(args).toContain("--resume-playback=no");
  expect(args).toContain("--autofit-larger=90%x90%");
  expect(args).toContain("--cache=yes");
  expect(args).toContain("--cache-pause=yes");
  expect(args).toContain("--cache-pause-wait=2");
  expect(args).toContain("--demuxer-readahead-secs=60");
  expect(args).toContain("--demuxer-max-bytes=200MiB");
  expect(args).toContain("--input-ipc-server=/tmp/kunai-test.sock");
  expect(args.filter((arg) => arg.startsWith("--sub-file="))).toEqual([
    "--sub-file=/owned/en.srt",
    "--sub-file=/owned/ar.srt",
    "--sub-file=/owned/fr.srt",
  ]);
});

test("buildMpvArgs rejects raw remote and option-injection subtitle URLs from launch inventory", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/master.m3u8",
      headers: {},
      subtitle: "https://sub.example/en.srt",
      subtitleTracks: [
        { url: "--script=evil.lua", language: "evil" },
        { url: "https://sub.example/ar.srt", language: "ar" },
      ],
      displayTitle: "Unsafe subtitle inventory",
    },
    null,
  );

  expect(args.filter((arg) => arg.startsWith("--sub-file="))).toEqual([]);
});

test("buildMpvArgs uses fast-start demuxer profile when startupPriority is fast", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/stream.m3u8",
      headers: {},
      subtitle: null,
      displayTitle: "Fast",
    },
    null,
    { mpv: { startupPriority: "fast" } },
  );
  expect(args).toContain("--demuxer-readahead-secs=10");
  expect(args).toContain("--demuxer-max-bytes=48MiB");
  expect(args.some((arg) => arg.includes("reconnect_delay_max=3"))).toBe(true);
});

test("buildMpvArgs debug mode does not pass unsupported term-msg-level", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/stream.m3u8",
      headers: {},
      subtitle: null,
      displayTitle: "Debug",
    },
    null,
    { mpv: { debug: true } },
  );
  expect(args).toContain("--msg-level=all=v");
  expect(args.some((arg) => arg.startsWith("--term-msg-level"))).toBe(false);
});

test("buildMpvArgs passes --script-opts when scriptOpts is set", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/master.m3u8",
      headers: {},
      subtitle: null,
      displayTitle: "Test",
    },
    "/tmp/kunai-test.sock",
    { scriptOpts: "kunai-bridge-margin_bottom=130" },
  );
  expect(args).toContain("--script-opts=kunai-bridge-margin_bottom=130");
});

test("shouldApplyStartAtSeek is true for small resume offsets", () => {
  expect(shouldApplyStartAtSeek(3)).toBe(true);
  expect(shouldApplyStartAtSeek(0.5)).toBe(true);
  expect(shouldApplyStartAtSeek(undefined)).toBe(false);
  expect(shouldApplyStartAtSeek(0)).toBe(false);
});

test("buildMpvArgs passes --start for small offsets when includeStartArg is true", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/master.m3u8",
      headers: {},
      subtitle: null,
      displayTitle: "Test",
      startAt: 4,
    },
    "/tmp/kunai-test.sock",
    { includeStartArg: true },
  );
  expect(args).toContain("--start=4");
});

test("buildMpvArgs can defer resume seeking to IPC for persistent playback", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/master.m3u8",
      headers: {},
      subtitle: null,
      displayTitle: "Frieren - S01E09",
      startAt: 128,
    },
    "/tmp/kunai-test.sock",
    { persistent: true, includeStartArg: false },
  );

  expect(args).toContain("--keep-open=no");
  expect(args).toContain("--idle=yes");
  expect(args).toContain("--resume-playback=no");
  expect(args).not.toContain("--start=128");
});

test("buildMpvArgs suppresses launch --start by default for persistent playback", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/master.m3u8",
      headers: {},
      subtitle: null,
      displayTitle: "Friends - S01E09",
      startAt: 562,
    },
    "/tmp/kunai-test.sock",
    { persistent: true },
  );

  expect(args).toContain("--idle=yes");
  expect(args).not.toContain("--start=562");
});

test("buildMpvArgs keeps mpv alive between files for persistent autoplay chains", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/master.m3u8",
      headers: {},
      subtitle: null,
      displayTitle: "Breaking Bad - S02E05",
    },
    "/tmp/kunai-test.sock",
    { persistent: true },
  );

  expect(args).toContain("--keep-open=no");
  expect(args).toContain("--idle=yes");
  expect(args).toContain("--force-window=yes");
});

test("shouldAbortLaunchForDefinitivePreflight aborts only before IPC takes over", () => {
  expect(
    shouldAbortLaunchForDefinitivePreflight(
      { status: "unreachable", reason: "HTTP 404", definitive: true },
      false,
    ),
  ).toBe(true);
  expect(
    shouldAbortLaunchForDefinitivePreflight(
      { status: "unreachable", reason: "HTTP 404", definitive: true },
      true,
    ),
  ).toBe(false);
  expect(
    shouldAbortLaunchForDefinitivePreflight(
      { status: "unreachable", reason: "transient fetch failed", definitive: false },
      false,
    ),
  ).toBe(false);
  expect(shouldAbortLaunchForDefinitivePreflight({ status: "timeout" }, false)).toBe(false);
  expect(shouldAbortLaunchForDefinitivePreflight({ status: "reachable" }, false)).toBe(false);
});

test("buildMpvArgs maps language preferences to mpv alang/slang", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/master.m3u8",
      headers: {},
      subtitle: null,
      audioPreference: "original",
      subtitlePreference: "none",
      displayTitle: "Language wiring",
    },
    "/tmp/kunai-test.sock",
  );

  expect(args).toContain("--alang=orig");
  expect(args).toContain("--slang=no");
  expect(args).toContain("--sid=no");
});

test("buildMpvArgs turns Kunai's sub/dub audio modes into tracks mpv can match", () => {
  // The Tracks panel writes the mode into the audio profile. `--alang=dub`
  // matches no track, so on a multi-audio master mpv stayed on the default
  // Japanese one and a dub request played the sub.
  const argsFor = (audioPreference: string) =>
    buildMpvArgs(
      {
        url: "https://cdn.example/master.m3u8",
        headers: {},
        subtitle: null,
        audioPreference,
        subtitlePreference: "en",
        displayTitle: "Audio mode",
      },
      "/tmp/kunai-test.sock",
    );

  expect(argsFor("dub")).toContain("--alang=en");
  expect(argsFor("sub")).toContain("--alang=orig");
  expect(argsFor("DUB")).toContain("--alang=en");
  expect(argsFor("en")).toContain("--alang=en");
});

test("buildMpvArgs skips slang for interactive subtitle mode", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/master.m3u8",
      headers: {},
      subtitle: null,
      audioPreference: "ja",
      subtitlePreference: "interactive",
      displayTitle: "Interactive subtitle picker",
    },
    "/tmp/kunai-test.sock",
  );

  expect(args).toContain("--alang=ja");
  expect(args.some((arg) => arg.startsWith("--slang="))).toBe(false);
});

test("buildMpvArgs keeps legacy fzf subtitle mode compatibility without slang", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/master.m3u8",
      headers: {},
      subtitle: null,
      subtitlePreference: "fzf",
      displayTitle: "Legacy subtitle mode compatibility",
    },
    "/tmp/kunai-test.sock",
  );

  expect(args.some((arg) => arg.startsWith("--slang="))).toBe(false);
});

test("collectAdditionalSubtitleTracks keeps tracks that differ only by query", () => {
  const en = "https://www.youtube.com/api/timedtext?v=abc&lang=en";
  const fr = "https://www.youtube.com/api/timedtext?v=abc&lang=fr";
  expect(
    collectAdditionalSubtitleTracks(en, [
      { url: en, language: "en" },
      { url: fr, language: "fr" },
    ]).map((track) => track.language),
  ).toEqual(["fr"]);
  expect(
    describeSubtitleTrackForMpv(fr, [
      { url: en, language: "en" },
      { url: fr, language: "fr" },
    ]).language,
  ).toBe("fr");
});

test("collectAdditionalSubtitleTracks excludes the primary subtitle and dedupes extras", () => {
  expect(
    collectAdditionalSubtitleTracks("https://sub.example/en.srt", [
      { url: "https://sub.example/en.srt", language: "en" },
      { url: "https://sub.example/ar.srt", language: "ar" },
      { url: "https://sub.example/ar.srt", language: "ar" },
      { url: "https://sub.example/fr.srt", language: "fr" },
    ]),
  ).toEqual([
    { url: "https://sub.example/ar.srt", language: "ar" },
    { url: "https://sub.example/fr.srt", language: "fr" },
  ]);
});

test("collectAdditionalSubtitleTracks dedupes equivalent subtitle URLs with query churn", () => {
  expect(
    collectAdditionalSubtitleTracks("https://sub.example/en.vtt?q=first", [
      { url: "https://sub.example/en.vtt?q=second", language: "en" },
      { url: "https://sub.example/fr.vtt?q=first", language: "fr" },
      { url: "https://sub.example/fr.vtt?q=second", language: "fr" },
    ]),
  ).toEqual([{ url: "https://sub.example/fr.vtt?q=first", language: "fr" }]);
});

test("collectLaunchSubtitleFiles keeps the selected subtitle first and dedupes inventory", () => {
  expect(
    collectLaunchSubtitleFiles("https://sub.example/en.vtt?q=selected", [
      { url: "https://sub.example/ar.vtt", language: "ar" },
      { url: "https://sub.example/en.vtt?q=alternate", language: "en" },
      { url: "https://sub.example/fr.vtt", language: "fr" },
      { url: "https://sub.example/fr.vtt", language: "fr" },
    ]),
  ).toEqual([
    "https://sub.example/en.vtt?q=selected",
    "https://sub.example/ar.vtt",
    "https://sub.example/fr.vtt",
  ]);
});

test("describeSubtitleTrackForMpv names selected subtitle tracks from inventory", () => {
  expect(
    describeSubtitleTrackForMpv("https://sub.example/en.vtt?q=selected", [
      {
        url: "https://sub.example/en.vtt?q=inventory",
        language: "en",
        display: "English SDH",
        sourceName: "wyzie",
        sourceKind: "external",
      },
    ]),
  ).toEqual({ title: "English SDH", language: "en" });
});

test("a persistent HLS launch does not disable ytdl process-wide", () => {
  // `--ytdl=no` cannot be lifted by a later per-file `ytdl: "yes"`, so a
  // persistent session launched on HLS could never play YouTube afterwards.
  const args = buildMpvArgs(
    { url: "https://cdn.example/episode.m3u8", headers: {}, subtitle: null, displayTitle: "Ep 1" },
    "/tmp/kunai-test.sock",
    { persistent: true },
  );
  expect(args).not.toContain("--ytdl=no");
});

test("a one-shot HLS launch still disables ytdl", () => {
  const args = buildMpvArgs(
    { url: "https://cdn.example/episode.m3u8", headers: {}, subtitle: null, displayTitle: "Ep 1" },
    "/tmp/kunai-test.sock",
    {},
  );
  expect(args).toContain("--ytdl=no");
});

test("a persistent session carries the ytdl guard even when it launches on a direct stream", () => {
  // script-opts cannot be set per-file, and a persistent session is handed later
  // episodes over IPC — including YouTube. Without the guard at launch,
  // mpv-ytdlautoformat overrides Kunai's ytdl-format for the whole session.
  const args = buildMpvArgs(
    { url: "https://cdn.example/episode.m3u8", headers: {}, subtitle: null, displayTitle: "Ep 1" },
    "/tmp/kunai-test.sock",
    { persistent: true },
  );
  expect(args).toContain(
    "--script-opts=ytdlautoformat-domains=,ytdl_hook-exclude=%19%%.googlevideo%.com/",
  );
});

test("a persistent launch scopes request options to the initial file", () => {
  // Process-wide --referrer/--user-agent/--http-header-fields would leak into
  // every later IPC loadfile that carries no headers of its own; mpv restores
  // the baseline only when they ride the file's `--{ ... --}` group.
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/episode.mp4",
      headers: {
        Referer: "https://provider.example/",
        "User-Agent": "FixtureUA/1.0",
        Origin: "https://provider.example",
      },
      subtitle: null,
      displayTitle: "Ep 1",
    },
    "/tmp/kunai-test.sock",
    { persistent: true, sensitiveOptionsPath: "/tmp/kunai-secret.conf" },
  );

  expect(args.slice(-6)).toEqual([
    "--{",
    "--referrer=https://provider.example/",
    "--user-agent=FixtureUA/1.0",
    "--include=/tmp/kunai-secret.conf",
    "https://cdn.example/episode.mp4",
    "--}",
  ]);
  // Nothing request-scoped also rides argv as a process option.
  const processWide = args.slice(0, -6);
  expect(
    processWide.some(
      (arg) =>
        arg.startsWith("--referrer=") ||
        arg.startsWith("--user-agent=") ||
        arg.startsWith("--include=") ||
        arg.startsWith("--http-header-fields="),
    ),
  ).toBe(false);
});

test("a persistent addon launch keeps request options inside its file group", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/episode.mp4",
      headers: { Referer: "https://provider.example/" },
      subtitle: null,
      displayTitle: "Ep 1",
      stremioAddon: true,
    },
    "/tmp/kunai-test.sock",
    { persistent: true },
  );

  const open = args.indexOf("--{");
  const close = args.indexOf("--}");
  expect(open).toBeGreaterThanOrEqual(0);
  expect(close).toBeGreaterThan(open);
  const scoped = args.slice(open + 1, close);
  expect(scoped).toEqual([
    "--referrer=https://provider.example/",
    "--stream-lavf-o=max_redirects=0",
    "--load-unsafe-playlists=no",
    "--tls-verify=yes",
    "--ytdl=no",
    "https://cdn.example/episode.mp4",
  ]);
  expect(args.filter((arg) => arg.startsWith("--referrer="))).toHaveLength(1);
});

test("a persistent addon launch confines --ytdl=no to the addon file group", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/episode.mp4",
      headers: {},
      subtitle: null,
      displayTitle: "Ep 1",
      stremioAddon: true,
    },
    "/tmp/kunai-test.sock",
    { persistent: true },
  );

  const open = args.indexOf("--{");
  const close = args.indexOf("--}");
  expect(open).toBeGreaterThanOrEqual(0);
  expect(close).toBeGreaterThan(open);
  const ytdlOff = args.indexOf("--ytdl=no");
  // One occurrence, inside the file-local group — a persistent session must
  // keep process-wide ytdl available for later YouTube loadfiles.
  expect(args.filter((arg) => arg === "--ytdl=no")).toHaveLength(1);
  expect(ytdlOff).toBeGreaterThan(open);
  expect(ytdlOff).toBeLessThan(close);
  expect(args.indexOf("https://cdn.example/episode.mp4")).toBeGreaterThan(open);
  expect(args.indexOf("https://cdn.example/episode.mp4")).toBeLessThan(close);
});

test("an ordinary persistent direct stream is not ytdl-disabled", () => {
  const args = buildMpvArgs(
    { url: "https://cdn.example/episode.mp4", headers: {}, subtitle: null, displayTitle: "Ep 1" },
    "/tmp/kunai-test.sock",
    { persistent: true },
  );
  expect(args).not.toContain("--ytdl=no");
});

test("a one-shot addon launch keeps its process-wide --ytdl=no only", () => {
  const args = buildMpvArgs(
    {
      url: "https://cdn.example/episode.mp4",
      headers: {},
      subtitle: null,
      displayTitle: "Ep 1",
      stremioAddon: true,
    },
    null,
    {},
  );
  const occurrences = args.flatMap((arg, index) => (arg === "--ytdl=no" ? [index] : []));
  expect(occurrences).toHaveLength(1);
  expect(occurrences[0]).toBeLessThan(args.indexOf("--{"));
});

test("a one-shot direct stream does not get the ytdl guard", () => {
  const args = buildMpvArgs(
    { url: "https://cdn.example/episode.m3u8", headers: {}, subtitle: null, displayTitle: "Ep 1" },
    "/tmp/kunai-test.sock",
    {},
  );
  expect(args.some((arg) => arg.startsWith("--script-opts="))).toBe(false);
});

test("network preflight follows explicit target authority on every platform", () => {
  for (const file of ["/media/owned.mp4", "C:\\Media\\owned.mp4", "file:///media/owned.mp4"]) {
    expect(needsMpvNetworkPreflight(file, "local")).toBe(false);
    expect(needsMpvNetworkPreflight(file)).toBe(true);
  }
  expect(needsMpvNetworkPreflight("https://example.test/movie.mp4", "local")).toBe(true);
  expect(needsMpvNetworkPreflight("--script=evil.lua", "local")).toBe(true);
});
