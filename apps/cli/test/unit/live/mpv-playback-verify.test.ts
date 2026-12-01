import { describe, expect, test } from "bun:test";

import {
  buildMpvIpcMessage,
  buildMpvPlaybackVerifyArgs,
  buildMpvSeekIpcMessage,
  countMpvDecodedFrames,
  createMpvDecodedFrameTracker,
  parseMpvTrackInventory,
  redactMpvArgsForLog,
} from "../../live/mpv-playback-verify";

describe("mpv playback verify args", () => {
  test("splits referer/user-agent to dedicated options and the rest to header fields", () => {
    const args = buildMpvPlaybackVerifyArgs({
      url: "https://cdn.example/watch/master.m3u8",
      headers: {
        referer: "https://provider.example/title",
        "user-agent": "kunai-test/1.0",
        Origin: "https://provider.example",
        Cookie: "session=abc",
      },
      frames: 30,
    });
    expect(args).toContain("--referrer=https://provider.example/title");
    expect(args).toContain("--user-agent=kunai-test/1.0");
    expect(args).toContain(
      "--http-header-fields=Origin: https://provider.example,Cookie: session=abc",
    );
    expect(args.slice(-2)).toEqual(["--", "https://cdn.example/watch/master.m3u8"]);
  });

  test("adds the IPC server and uses the full pre/post-seek frame budget", () => {
    const args = buildMpvPlaybackVerifyArgs({
      url: "https://cdn.example/v.m3u8",
      frames: 30,
      frameBudget: 38,
      ipcPath: "/tmp/kunai-mpv-verify-test.sock",
    });

    expect(args).toContain("--frames=38");
    expect(args).toContain("--input-ipc-server=/tmp/kunai-mpv-verify-test.sock");
  });

  test("external subtitles are attached like production and redacted in reports", () => {
    const args = buildMpvPlaybackVerifyArgs({
      url: "https://cdn.example/v.m3u8",
      subtitles: ["https://subs.example/en.vtt?token=secret"],
    });

    expect(args).toContain("--sub-file=https://subs.example/en.vtt?token=secret");
    const redacted = redactMpvArgsForLog(args).join(" ");
    expect(redacted).toContain("--sub-file=REDACTED");
    expect(redacted).not.toContain("secret");
  });

  test("log redaction keeps the temporary IPC path out of reports", () => {
    const args = buildMpvPlaybackVerifyArgs({
      url: "https://cdn.example/v.m3u8",
      ipcPath: "/tmp/kunai-mpv-verify-secret.sock",
    });

    const redacted = redactMpvArgsForLog(args).join(" ");
    expect(redacted).toContain("--input-ipc-server=REDACTED");
    expect(redacted).not.toContain("kunai-mpv-verify-secret");
  });

  test("builds an absolute mpv seek IPC command", () => {
    expect(buildMpvSeekIpcMessage(12.5)).toBe(
      '{"command":["seek",12.5,"absolute"],"request_id":1}\n',
    );
    expect(buildMpvIpcMessage(["get_property", "duration"], 2)).toBe(
      '{"command":["get_property","duration"],"request_id":2}\n',
    );
  });

  test("parses audio and subtitle inventory from the mpv track list", () => {
    const inventory = parseMpvTrackInventory([
      { type: "video", selected: true },
      { type: "audio", lang: "eng", selected: true },
      { type: "audio", lang: "jpn" },
      { type: "sub", lang: "eng", selected: true },
      { type: "sub", lang: "spa" },
    ]);

    expect(inventory).toEqual({
      videoTracks: 1,
      audioTracks: 2,
      subtitleTracks: 2,
      audioLanguages: ["eng", "jpn"],
      subtitleLanguages: ["eng", "spa"],
      selectedAudioLanguage: "eng",
      selectedSubtitleLanguage: "eng",
    });
  });

  test("rejects a non-array mpv track list without inventing evidence", () => {
    expect(parseMpvTrackInventory(null)).toBeNull();
    expect(parseMpvTrackInventory({ type: "video" })).toBeNull();
  });

  test("drops comma-bearing values mpv cannot represent", () => {
    const args = buildMpvPlaybackVerifyArgs({
      url: "https://cdn.example/v.m3u8",
      headers: { Cookie: "a=1, b=2", referer: "https://provider.example" },
    });
    expect(args.some((arg) => arg.includes("a=1"))).toBe(false);
    expect(args).toContain("--referrer=https://provider.example");
  });

  test("headless decode flags come first and URL is last", () => {
    const args = buildMpvPlaybackVerifyArgs({ url: "https://cdn.example/v.m3u8" });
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
    expect(args.at(-1)).toBe("https://cdn.example/v.m3u8");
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

  test("does not time a frame from a fragment that never becomes evidence", () => {
    let now = 100;
    const tracker = createMpvDecodedFrameTracker(() => now);
    tracker.feed("[ffmpeg] Parsed_showinfo_0: n:");
    tracker.finish();

    expect(tracker.count).toBe(0);
    expect(tracker.firstFrameAt).toBeNull();
  });

  test("mp4upload keeps its tls-verify exception", () => {
    const args = buildMpvPlaybackVerifyArgs({ url: "https://s1.mp4upload.com/file.mp4" });
    expect(args).toContain("--tls-verify=no");
  });

  test("log redaction keeps cookie values out of reports", () => {
    const args = buildMpvPlaybackVerifyArgs({
      url: "https://cdn.example/v.m3u8",
      headers: { Cookie: "CloudFront-Signature=secret" },
    });
    expect(args.some((arg) => arg.includes("secret"))).toBe(true);
    const redacted = redactMpvArgsForLog(args);
    expect(redacted.some((arg) => arg.includes("secret"))).toBe(false);
    expect(redacted.some((arg) => arg.includes("Cookie: REDACTED"))).toBe(true);
  });

  test("redacts every credential-bearing header, not just Cookie", () => {
    // Cookie was the only name handled, so an Authorization or API-key header
    // rode into the report in the clear.
    const args = buildMpvPlaybackVerifyArgs({
      url: "https://cdn.example/master.m3u8",
      headers: {
        Origin: "https://player.example",
        Authorization: "Bearer super-secret-token",
        "X-Api-Key": "k-9f3c2211",
      },
    });

    const joined = redactMpvArgsForLog(args).join(" ");

    expect(joined).not.toContain("super-secret-token");
    expect(joined).not.toContain("k-9f3c2211");
  });

  test("leaves an unsigned value byte-identical to what was sent", () => {
    // The report is read as a record of the actual request; URL normalisation
    // (an empty path becoming "/") would make it disagree with the wire.
    const args = buildMpvPlaybackVerifyArgs({
      url: "https://cdn.example/master.m3u8",
      headers: { Origin: "https://www.vidking.net" },
    });

    expect(redactMpvArgsForLog(args).join(" ")).toContain("Origin: https://www.vidking.net");
    expect(redactMpvArgsForLog(args).join(" ")).not.toContain("vidking.net/");
  });

  test("keeps non-credential header values readable", () => {
    // The report is a review artifact: `Origin: …` is what proved the Videasy
    // CDN fix, so blanket redaction would remove the evidence it exists for.
    const args = buildMpvPlaybackVerifyArgs({
      url: "https://cdn.example/master.m3u8",
      headers: { Origin: "https://player.example" },
    });

    expect(redactMpvArgsForLog(args).join(" ")).toContain("Origin: https://player.example");
  });

  test("redacts a signed referer without losing which site it names", () => {
    const args = buildMpvPlaybackVerifyArgs({
      url: "https://cdn.example/master.m3u8",
      headers: { referer: "https://site.example/watch?token=abcdef123456&sig=zzz" },
    });

    const joined = redactMpvArgsForLog(args).join(" ");

    expect(joined).not.toContain("abcdef123456");
    expect(joined).toContain("site.example");
  });
});
