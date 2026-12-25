import { describe, expect, test } from "bun:test";
import { chmod, rm } from "node:fs/promises";
import { join } from "node:path";

import { createPrivateTempDir } from "@/infra/fs/temp-dir";

import {
  buildMpvPlaybackRequest,
  captureMpvFrame,
  countMpvDecodedFrames,
  createMpvDecodedFrameTracker,
  mpvSmokeDiagnostics,
  redactedMpvOutput,
  readMediaSeconds,
  verifyStreamPlaysInMpv,
} from "../../live/mpv-playback-verify";
import { classifyProviderHealth } from "../../live/provider-matrix-report";
import { runLiveSmoke } from "../../live/provider-matrix-runner";

describe("mpv playback verify args", () => {
  test("splits referer/user-agent to dedicated options and the rest to header fields", () => {
    const { args, conf } = buildMpvPlaybackRequest({
      url: "https://cdn.example/watch/master.m3u8",
      headers: {
        referer: "https://provider.example/title",
        "user-agent": "kunai-test/1.0",
        Origin: "https://provider.example",
        Cookie: "session=abc",
      },
      frames: 30,
    });
    expect(conf).toContain("referrer=%30%https://provider.example/title\n");
    expect(conf).toContain("user-agent=%14%kunai-test/1.0\n");
    expect(conf).toContain("Origin: https://provider.example,Cookie: session=abc\n");
    expect(args.join(" ")).not.toContain("session=abc");
    expect(args.at(-1)).toBe("--playlist=-");
  });

  test("invalid frame budgets cannot pass a decode check", () => {
    for (const frames of [0, -1, 0.25, Number.NaN, Infinity]) {
      expect(() => buildMpvPlaybackRequest({ url: "fixture.mp4", frames })).toThrow(RangeError);
    }
  });

  test("drops comma-bearing values mpv cannot represent", () => {
    const { conf } = buildMpvPlaybackRequest({
      url: "https://cdn.example/v.m3u8",
      headers: { Cookie: "a=1, b=2", referer: "https://provider.example" },
    });
    expect(conf).not.toContain("a=1");
    expect(conf).toContain("https://provider.example");
  });

  test("headless decode flags come first and the URL stays off argv", () => {
    const { args } = buildMpvPlaybackRequest({ url: "https://cdn.example/v.m3u8" });
    expect(args.slice(0, 5)).toEqual([
      "--no-config",
      "--force-window=no",
      "--vo=null",
      "--ao=null",
      "--frames=30",
    ]);
    expect(args).toContain("--msg-level=ffmpeg=debug");
    expect(args).toContain("--vf=lavfi=[showinfo]");
    expect(args.some((arg) => arg.startsWith("--term-status-msg="))).toBe(false);
    expect(args.at(-1)).toBe("--playlist=-");
    expect(args).toContain("--ytdl=no");
    expect(args.join(" ")).not.toContain("cdn.example");
  });

  test("counts distinct showinfo frames without crediting repeated lines", () => {
    const output = [
      "[ffmpeg] Parsed_showinfo_0: n:   0 pts:      0 type:I",
      "[ffmpeg] Parsed_showinfo_0: n:   1 pts:  40000 type:B",
      "[ffmpeg] Parsed_showinfo_0: n:   1 pts:  40000 type:B",
      "[ffmpeg] Parsed_showinfo_0: n:   2 pts:  80000 type:B",
    ].join("\n");

    expect(countMpvDecodedFrames(output)).toBe(3);
  });

  test("counts a reset showinfo counter as a new filter generation", () => {
    const output = [
      "[ffmpeg] Parsed_showinfo_0: n:   0 pts:      0 type:I",
      "[ffmpeg] Parsed_showinfo_0: n:   1 pts:  40000 type:B",
      "[ffmpeg] Parsed_showinfo_0: n:   0 pts:      0 type:I",
      "[ffmpeg] Parsed_showinfo_0: n:   1 pts:  40000 type:B",
    ].join("\n");

    expect(countMpvDecodedFrames(output)).toBe(4);
  });

  test("counts no frames without decoded-filter evidence", () => {
    expect(countMpvDecodedFrames("Exiting... (End of file)\n")).toBe(0);
  });

  test("tracks the first decoded frame across chunk boundaries", () => {
    let now = 100;
    const tracker = createMpvDecodedFrameTracker(() => now);
    tracker.feed("[ffmpeg] Parsed_showinfo_0: n:");
    now = 180;
    tracker.feed("   0 pts: 0 type:I\n[ffmpeg] Parsed_showinfo_0: n:");
    tracker.finish();

    expect(tracker.count).toBe(1);
    expect(tracker.firstFrameAt).toBe(180);
  });

  test("interleaved stdout and stderr fragments keep their own line buffers", () => {
    const tracker = createMpvDecodedFrameTracker();
    const stdout = tracker.sink();
    const stderr = tracker.sink();

    // mpv writes a frame line to stdout split across reads while stderr emits
    // its own frame line in between. With one shared buffer the stderr chunk
    // splices into the middle of the stdout line and both parses fail.
    stdout.feed("[ffmpeg] Parsed_showinfo_0: n:");
    stderr.feed("[ffmpeg] Parsed_showinfo_0: n:   7 pts: 1 type:B\n");
    stdout.feed("   3 pts: 0 type:I\n");
    tracker.finish();

    expect(tracker.count).toBe(2);
  });

  test("does not time a frame from a fragment that never becomes evidence", () => {
    let now = 100;
    const tracker = createMpvDecodedFrameTracker(() => now);
    tracker.feed("[ffmpeg] Parsed_showinfo_0: n:");
    tracker.finish();

    expect(tracker.count).toBe(0);
    expect(tracker.firstFrameAt).toBeNull();
  });

  test("mp4upload keeps its tls-verify exception", () => {
    const { args } = buildMpvPlaybackRequest({ url: "https://s1.mp4upload.com/file.mp4" });
    expect(args).toContain("--tls-verify=no");
  });

  test("keeps private headers and signed URLs out of both argv and the report", () => {
    const { args, conf, reportArgs } = buildMpvPlaybackRequest({
      url: "https://cdn.example/master.m3u8?token=fixture-secret",
      headers: {
        Cookie: "CloudFront-Signature=fixture-secret",
        Authorization: "Bearer fixture-secret",
        "X-Api-Key": "fixture-secret",
        "X-Custom": "fixture-secret",
        "user-agent": "é #1",
        Origin: "https://www.vidking.net",
        referer: "https://site.example/watch?token=fixture-secret",
      },
    });
    expect(conf).toContain("Cookie: CloudFront-Signature=fixture-secret");
    expect(conf).toContain("Authorization: Bearer fixture-secret");
    expect(conf).toContain("user-agent=%5%é #1");
    expect(args.join(" ")).not.toContain("fixture-secret");
    const report = reportArgs.join(" ");
    expect(report).not.toContain("fixture-secret");
    expect(report).toContain("Origin: https://www.vidking.net");
    expect(report).not.toContain("vidking.net/");
    expect(report).toContain("--referrer=https://site.example");
    expect(report).toContain("Cookie: REDACTED");
  });

  test("rejects extra playlist entries and keeps extractor fallback limited to YouTube", () => {
    expect(() =>
      buildMpvPlaybackRequest({ url: "https://cdn.example/a\nhttps://cdn.example/b" }),
    ).toThrow();
    expect(
      buildMpvPlaybackRequest({ url: "https://www.youtube.com/watch?v=fixture" }).args,
    ).not.toContain("--ytdl=no");
    expect(
      buildMpvPlaybackRequest({ url: "https://cdn.example/?ref=youtube.com/watch" }).args,
    ).toContain("--ytdl=no");
    expect(buildMpvPlaybackRequest({ url: "https://notmp4upload.com/a.mp4" }).args).not.toContain(
      "--tls-verify=no",
    );
  });

  test("selects actual HTTP failures before truncation without echoing request details", () => {
    for (const [line, health] of [
      ["Failed to open stream (HTTP error 503 Service Unavailable)", "environment-network"],
      ["HTTP/1.1 403 Forbidden", "environment-network"],
      ["HTTP error 404 Not Found", "provider-drift"],
      ["Could not resolve host", "environment-network"],
    ] as const) {
      const reason = redactedMpvOutput(
        [
          "noise".repeat(300),
          "[ffmpeg] HTTP/1.1 200 OK",
          "Authorization: Bearer fixture-secret",
          "[ffmpeg] Cookie: fixture-secret",
          "[ffmpeg] " + line + " https://example.invalid/?sig=fixture-secret",
        ].join("\n"),
      );
      expect(reason).not.toContain("fixture-secret");
      expect(reason).not.toContain("noise");
      expect(reason).not.toContain("200");
      expect(reason.length).toBeGreaterThan(0);
      expect(classifyProviderHealth({ mpv: { ok: false, reason } })).toBe(health);
    }
  });

  test("safe terminal lines are the fallback when backend diagnostics carry no failure", () => {
    const reason = redactedMpvOutput(
      "Cookie: fixture-secret\n[ffmpeg] fixture-secret\nDecoder unavailable https://example.invalid/fixture-secret",
    );
    expect(reason).toContain("Decoder unavailable");
    expect(reason).not.toContain("fixture-secret");
    expect(redactedMpvOutput("a".repeat(700))).toHaveLength(500);
  });

  test.skipIf(process.platform === "win32")(
    "frame counts and PNG captures use protected includes and clean up on failure and success",
    async () => {
      const dir = await createPrivateTempDir("fake-player");
      const mpvBinary = join(dir, "fake-mpv");
      const record = join(dir, "include-path");
      try {
        await Bun.write(
          mpvBinary,
          [
            "#!/usr/bin/env bun",
            "import { statSync } from 'node:fs';",
            "import { dirname, join } from 'node:path';",
            "const path = process.argv.find(a => a.startsWith('--include=')).slice(10);",
            "await Bun.write(join(import.meta.dir, 'include-path'), path);",
            "if (process.argv.join(' ').includes('fixture-secret')) process.exit(10);",
            "if ((statSync(path).mode & 0o777) !== 0o600 || (statSync(dirname(path)).mode & 0o777) !== 0o700) process.exit(11);",
            "if (!(await Bun.file(path).text()).includes('Cookie: session=fixture-secret')) process.exit(12);",
            "if ((await Bun.stdin.text()).trim() !== 'https://cdn.example/?sig=fixture-secret') process.exit(13);",
            "if (process.argv.includes('--vo=image')) {",
            "  if (!process.argv.includes('--frames=1') || !process.argv.includes('--ytdl=no')) process.exit(14);",
            "  if (!(await Bun.file(path).text()).includes('Authorization: Bearer fixture-secret')) process.exit(15);",
            "  console.error('fixture-secret');",
            "  process.exit(0);",
            "}",
            "console.log('noise'.repeat(200));",
            "console.error('[ffmpeg] HTTP error 503');",
            "process.exit(2);",
          ].join("\n"),
        );
        await chmod(mpvBinary, 0o700);
        const result = await verifyStreamPlaysInMpv({
          mpvBinary,
          url: "https://cdn.example/?sig=fixture-secret",
          headers: { Cookie: "session=fixture-secret" },
        });
        expect(result).toMatchObject({ ok: false, exitCode: 2, reason: "HTTP 503" });
        const path = await Bun.file(record).text();
        expect(await Bun.file(path).exists()).toBe(false);
        const capture = await captureMpvFrame(
          mpvBinary,
          {
            url: "https://cdn.example/?sig=fixture-secret",
            headers: { Cookie: "session=fixture-secret", Authorization: "Bearer fixture-secret" },
          },
          { directory: dir },
        );
        expect(capture).toEqual({ type: "exit", code: 0 });
        const pngPath = await Bun.file(record).text();
        expect(pngPath).not.toBe(path);
        expect(await Bun.file(pngPath).exists()).toBe(false);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
});

test("4K verification counts only matching decoded frames across fragmented output", () => {
  const t = createMpvDecodedFrameTracker(() => 19, true);
  t.feed("Parsed_showinfo_0: n: 0 pts: 0 s:1920x1080\nnoise s:3840x2160\n");
  expect(t.count).toBe(0);
  expect(t.firstFrameAt).toBeNull();
  t.feed("Parsed_showinfo_0: n: 1 pts: 1 s:3840x");
  t.feed("2160 type:I\nParsed_showinfo_0: n: 2 s:3840x21600\n");
  t.finish();
  expect(t.count).toBe(1);
  expect(t.firstFrameAt).toBe(19);
});

test("4K verification pins an explicit format and refuses foreign URLs or options", () => {
  const request = { url: "https://www.youtube.com/watch?v=fixture", youtube4kFormat: "313+ba" };
  const { args } = buildMpvPlaybackRequest(request);
  expect(args).toContain("--ytdl-format=313+ba");
  expect(args).toContain(
    "--ytdl-raw-options=ignore-config=,extractor-args=youtube:player_client=visionos",
  );
  expect(() => buildMpvPlaybackRequest({ ...request, url: "https://example.org/" })).toThrow();
  expect(() =>
    buildMpvPlaybackRequest({ ...request, youtube4kFormat: "313+ba,config=bad" }),
  ).toThrow();
});

test("resolution failures retain measured attempts without raw provider diagnostics", () => {
  const event = {
    type: "source:failed" as const,
    at: new Date().toISOString(),
    message: "private trace detail",
    streamId: "https://media.example/?signed=private",
    serverId: "private server",
    attempt: 2,
    durationMs: 385,
  };
  const failure = {
    error: "HTTP error 403 https://media.example/?signed=private",
    failureMessages: ["private upstream message"],
    failureCodes: ["network-error"],
    streamCandidates: 0,
    traceEventCount: 3,
    lastTraceEvent: event,
    sourceAttempts: [event],
  };
  const timing = { type: "source:failed" as const, attempt: 2, durationMs: 385 };
  expect(mpvSmokeDiagnostics(failure)).toEqual({
    error: "HTTP 403",
    failureCodes: ["network-error"],
    streamCandidates: 0,
    traceEventCount: 3,
    lastTraceEvent: timing,
    sourceAttempts: [timing],
  });
  expect(mpvSmokeDiagnostics({ traceEventCount: 0, failureCodes: [] })).toMatchObject({
    traceEventCount: 0,
    lastTraceEvent: null,
    sourceAttempts: [],
  });
});

test.skipIf(process.platform === "win32")(
  "matrix removes private files when the smoke cannot run its exit handler",
  async () => {
    const result = await runLiveSmoke(
      [
        process.execPath,
        "-e",
        `
    import { writeFileSync, writeSync } from "node:fs";
    import { join } from "node:path";
    import { createProviderSmokeProfile } from "./test/live/provider-smoke";
    import { createPrivateTempDir } from "./src/infra/fs/temp-dir";
    createProviderSmokeProfile("interrupt");
    const path = join(await createPrivateTempDir("playback-verify"), "request.conf");
    writeFileSync(path, "fixture", { mode: 0o600 });
    writeSync(1, path);
    process.kill(process.pid, "SIGKILL");
  `,
      ],
      30_000,
    );
    expect(result.timedOut).toBe(false);
    expect(result.stdout).toContain("kunai-matrix-");
    expect(result.stdout).toEndWith("request.conf");
    expect(await Bun.file(result.stdout).exists()).toBe(false);
  },
  40_000,
);

test("PNG capture only sets a YouTube format for a YouTube fixture", () => {
  const png = { directory: "frames", youtubeFormat: "313+ba" };
  const url = "https://www.youtube.com/watch?v=fixture";
  const { args, conf } = buildMpvPlaybackRequest({ url }, png);
  expect(conf).toContain("ytdl-format=%6%313+ba");
  expect(args).toContain("--vo-image-format=png");
  expect(args).not.toContain("--ytdl=no");
  expect(() => buildMpvPlaybackRequest({ url: "https://example.org" }, png)).toThrow();
  expect(() =>
    buildMpvPlaybackRequest({ url }, { ...png, youtubeFormat: "313\ninclude=file" }),
  ).toThrow();
});

test("the stream's length is read, so a short notice cannot pass as a film", () => {
  expect(readMediaSeconds("[ffmpeg] noise\nkunai-media-seconds=15.018667\n")).toBeCloseTo(15.02);
  expect(readMediaSeconds("kunai-media-seconds=\n")).toBeNull();
});
