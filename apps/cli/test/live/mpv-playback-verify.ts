/**
 * Headless mpv playback verifier for live smokes — proves decode, not just probe 200.
 *
 * Opt-in only (needs network + mpv). Uses the same header split as production
 * (`normalizeStreamHttpHeaders` in `src/infra/player/mpv-stream-http-headers.ts`):
 * referer/user-agent via dedicated options, everything else via
 * `http-header-fields`. Values containing commas are dropped because mpv
 * splits that list on commas with no escape.
 *
 * Isolated by construction: callers resolve through `createProviderSmokeProfile`
 * + `resolveProviderSmokeStream`, so no live config/data/cache is touched.
 * Output is redacted (no URLs, cookies, or /tmp paths in the returned reason).
 */

import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { createPrivateTempDir } from "@/infra/fs/temp-dir";
import { scrubbedChildEnv } from "@/infra/os/child-env";
import { isLocalHlsManifestPlaybackUrl, isYoutubeWatchUrl } from "@/infra/player/mpv-playback-url";
import {
  LOCAL_HLS_DEMUXER_LAVF_OPTIONS,
  normalizeStreamHttpHeaders,
  shouldDisableMpvTlsVerify,
} from "@/infra/player/mpv-stream-http-headers";
import { DEFAULT_YOUTUBE_EXTRACTOR_ARGS } from "@kunai/config";
import type { ProviderTraceEventSummary } from "@kunai/core";
import { parseYoutubePlayerClients } from "@kunai/providers/youtube";

import type { ProviderSmokePayload } from "./provider-smoke";

export type MpvPlaybackHeaders = Record<string, string>;

export type MpvPlaybackVerifyResult =
  | {
      readonly ok: true;
      readonly exitCode: number;
      readonly frames: number;
      readonly durationMs: number;
      readonly timeToFirstFrameMs: number | null;
      /** Null when the stream does not say. */
      readonly mediaSeconds: number | null;
    }
  | {
      readonly ok: false;
      readonly exitCode: number | null;
      readonly reason: string;
      readonly frames: number;
      readonly durationMs: number;
      readonly timeToFirstFrameMs: number | null;
    };

type PlaybackInput = {
  readonly url: string;
  readonly headers?: MpvPlaybackHeaders;
  readonly frames?: number;
  readonly timeoutMs?: number;
  readonly youtube4kFormat?: string;
};

function publicOrigin(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
  } catch {
    // An opaque provider value is not safe to print.
  }
  return "REDACTED";
}

const MEDIA_SECONDS_MARK = "kunai-media-seconds=";

/** The length mpv reported once the file was open. */
export function readMediaSeconds(output: string): number | null {
  const match = output.match(/kunai-media-seconds=(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : null;
}

/** Only args go to the process list. Never serialize the private configuration. */
export function buildMpvPlaybackRequest(input: PlaybackInput, png?: PngOutput) {
  const frames = input.frames ?? 30;
  if (!Number.isSafeInteger(frames) || frames < 1)
    throw new RangeError("Expected a positive mpv frame count");
  if (!input.url.trim() || /[\r\n]/.test(input.url) || input.url.includes(String.fromCharCode(0)))
    throw new Error("Expected a single playback URL");
  const { referer, userAgent, origin, extraFields } = normalizeStreamHttpHeaders(input.headers);
  const fields = [...(origin ? [`Origin: ${origin}`] : []), ...extraFields];
  const options: string[] = [];
  const report: string[] = [];
  function add(name: string, value: string, summary: string) {
    if (value.includes(String.fromCharCode(0))) throw new Error("Invalid playback header");
    // mpv config quoting counts bytes, including non-ASCII header values.
    options.push(`${name}=%${Buffer.byteLength(value)}%${value}\n`);
    report.push(`--${name}=${summary}`);
  }
  if (referer) add("referrer", referer, publicOrigin(referer));
  if (userAgent) add("user-agent", userAgent, "REDACTED");
  if (fields.length) {
    const summary = [
      ...(origin ? [`Origin: ${publicOrigin(origin)}`] : []),
      ...extraFields.map((field) => `${field.slice(0, field.indexOf(":"))}: REDACTED`),
    ];
    add("http-header-fields", fields.join(","), summary.join(","));
  }
  const args = [
    "--no-config",
    "--force-window=no",
    png ? "--vo=image" : "--vo=null",
    "--ao=null",
    `--frames=${png ? 1 : frames}`,
    "--cache=yes",
    ...(isLocalHlsManifestPlaybackUrl(input.url)
      ? [`--demuxer-lavf-o=${LOCAL_HLS_DEMUXER_LAVF_OPTIONS}`]
      : []),
  ];
  if (png) {
    // Avoid the opening fade without downloading ten seconds on non-seekable relays.
    args.push(
      "--vo-image-format=png",
      `--vo-image-outdir=${png.directory}`,
      "--start=2",
      "--really-quiet",
    );
  } else {
    args.push(
      "--msg-level=ffmpeg=debug",
      "--vf=lavfi=[showinfo]",
      `--term-playing-msg=${MEDIA_SECONDS_MARK}\${=duration}`,
    );
  }
  // A failed direct stream would otherwise be retried by an external extractor
  // with the signed URL in its own command line and no provider headers.
  if (
    !isYoutubeWatchUrl(input.url) ||
    !/^https?:\/\/(?:(?:www|m)\.)?(?:youtube\.com|youtu\.be)\//i.test(input.url)
  )
    args.push("--ytdl=no");
  if (png?.youtubeFormat !== undefined) {
    if (args.includes("--ytdl=no") || /[\r\n]/.test(png.youtubeFormat))
      throw new Error("Expected a YouTube fixture");
    add("ytdl-format", png.youtubeFormat, "REDACTED");
  }
  if (input.youtube4kFormat !== undefined || png?.youtubeFormat !== undefined) {
    // Never pass profile credentials or arbitrary extractor options to yt-dlp.
    if (input.youtube4kFormat !== undefined) {
      if (args.includes("--ytdl=no") || !/^\d{1,5}(?:\+ba)?$/.test(input.youtube4kFormat))
        throw new Error("Expected an explicit YouTube video format");
      args.push(`--ytdl-format=${input.youtube4kFormat}`);
    }
    const [client] = parseYoutubePlayerClients(DEFAULT_YOUTUBE_EXTRACTOR_ARGS);
    if (client && !/^[a-z0-9_-]+$/.test(client)) throw new Error("Invalid YouTube fixture client");
    args.push(
      client
        ? `--ytdl-raw-options=ignore-config=,extractor-args=youtube:player_client=${client}`
        : "--ytdl-raw-options=ignore-config=",
    );
  }
  if (shouldDisableMpvTlsVerify(input.url, input.headers)) args.push("--tls-verify=no");
  // A one-line playlist on stdin also keeps signed stream URLs out of argv.
  args.push("--playlist=-");
  return { args, conf: options.join(""), reportArgs: [...args, ...report] };
}

/** How long mpv gets to honour SIGTERM before it is killed outright. */
const MPV_SIGTERM_GRACE_MS = 2_000;

// Return only recognized diagnostics from verbose backends. A status can be
// surrounded by signed URLs and request headers even on a single line.
const FAILURE =
  /\b(?:HTTP(?: error|\/\d(?:\.\d)?)?\s+[45]\d{2}|connection (?:refused|reset)|timed out|could not resolve|certificate|ssl|failed to open)\b/gi;
const PRIVATE_LINE =
  /\b(?:cookie|authorization|proxy-authorization|x-api-key|x-auth[\w-]*|x-[\w-]+|token|bearer|referrer|referer|user-agent|http-header-fields|include)\b/i;

export function redactedMpvOutput(output: string): string {
  const failures = new Set<string>();
  const fallback: string[] = [];
  for (const line of output.split(/[\r\n]+/)) {
    const matches = line.match(FAILURE);
    if (matches) {
      for (const match of matches) failures.add(match.replace(/^HTTP error /i, "HTTP "));
    } else if (!line.trimStart().startsWith("[ffmpeg") && !PRIVATE_LINE.test(line)) {
      fallback.push(line);
    }
  }
  const evidence = failures.size ? [...failures] : fallback;
  return evidence
    .join("\n")
    .trim()
    .replace(/https?:\/\/[^\s"'\\]+/gi, "https://REDACTED")
    .replace(/(?:\/(?:tmp|home|Users)\/|[a-z]:\\Users\\)[^\s"']+/gi, "REDACTED")
    .slice(0, 500);
}

// Both resolved and failed attempts may contain provider-supplied messages,
// signed stream identifiers or server names. Only publish structural evidence.
function traceTiming({ type, attempt, durationMs }: ProviderTraceEventSummary) {
  return { type, attempt, durationMs };
}

export function mpvSmokeDiagnostics(
  evidence: Pick<
    ProviderSmokePayload,
    | "error"
    | "failureCodes"
    | "streamCandidates"
    | "traceEventCount"
    | "lastTraceEvent"
    | "sourceAttempts"
  >,
) {
  return {
    error: evidence.error ? redactedMpvOutput(evidence.error) : undefined,
    failureCodes: evidence.failureCodes,
    streamCandidates: evidence.streamCandidates,
    traceEventCount: evidence.traceEventCount,
    lastTraceEvent: evidence.lastTraceEvent ? traceTiming(evidence.lastTraceEvent) : null,
    sourceAttempts: evidence.sourceAttempts?.map(traceTiming) ?? [],
  };
}

/**
 * Incremental decoded-frame observer. mpv writes showinfo lines while the
 * stream is still starting; feeding chunks live is what lets the verifier
 * measure time-to-first-decoded-frame instead of only total process duration.
 * Line fragments are buffered because process output is not line-aligned.
 */
export function createMpvDecodedFrameTracker(
  now: () => number = performance.now,
  require4k = false,
) {
  let count = 0;
  let highestInGeneration = -1;
  let firstFrameAt: number | null = null;
  const seenInGeneration = new Set<number>();

  const observe = (text: string) => {
    const pattern = require4k
      ? /Parsed_showinfo_\d+: n:\s*(\d+)([^\r\n]*)/g
      : /Parsed_showinfo_\d+: n:\s*(\d+)/g;
    for (const match of text.matchAll(pattern)) {
      if (require4k && !/\bs:3840x2160\b/.test(match[2] ?? "")) continue;
      const frame = Number(match[1]);
      if (!Number.isSafeInteger(frame)) continue;
      if (frame < highestInGeneration) {
        // mpv can recreate the lavfi graph when input format parameters change;
        // showinfo then restarts at n=0. A reset is a new generation, not a
        // duplicate of the previous graph's frames.
        highestInGeneration = -1;
        seenInGeneration.clear();
      }
      if (seenInGeneration.has(frame)) continue;
      seenInGeneration.add(frame);
      highestInGeneration = Math.max(highestInGeneration, frame);
      count += 1;
      if (firstFrameAt === null) firstFrameAt = now();
    }
  };

  // stdout and stderr interleave in time but never inside a line: each
  // stream needs its own partial-line buffer or a frame line split across
  // the two parses as garbage and real decodes go uncounted.
  const createSink = () => {
    let buffered = "";
    const sink = {
      feed(chunk: string): void {
        buffered += chunk;
        const lines = buffered.split("\n");
        buffered = lines.pop() ?? "";
        for (const line of lines) observe(line);
      },
      finish(): void {
        if (buffered) observe(buffered);
        buffered = "";
      },
    };
    return sink;
  };

  const sinks: ReturnType<typeof createSink>[] = [];
  const sink = () => {
    const next = createSink();
    sinks.push(next);
    return next;
  };
  const defaultSink = sink();

  return {
    feed: defaultSink.feed,
    sink,
    finish(): void {
      for (const open of sinks) open.finish();
    },
    get count(): number {
      return count;
    },
    get firstFrameAt(): number | null {
      return firstFrameAt;
    },
  };
}

/**
 * Count distinct frame numbers ffmpeg's `showinfo` filter reported. Those are
 * frames that actually entered mpv's decoded-video filter chain, not terminal
 * status samples; mpv versions also differ in whether the log line lands on
 * stdout or stderr, so callers pass both streams concatenated.
 */
export function countMpvDecodedFrames(output: string): number {
  const tracker = createMpvDecodedFrameTracker();
  tracker.feed(output);
  tracker.finish();
  return tracker.count;
}

async function collectStreamOutput(
  stream: ReadableStream<Uint8Array>,
  chunks: string[],
  onChunk?: (chunk: string) => void,
): Promise<void> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = new TextDecoder().decode(value);
      chunks.push(chunk);
      onChunk?.(chunk);
    }
  } catch {
    // Process output is diagnostic evidence; a read failure must not hang verification.
  } finally {
    reader.releaseLock();
  }
}

/**
 * Spawn headless mpv with ffmpeg's `showinfo` video filter and count the
 * distinct decoded frames that enter the filter chain. Success requires exit 0
 * and at least `frames` observed decoded frames. Non-zero exit, a short EOF, or
 * a timeout kill is a failed playback qualification even if the HTTP probe was
 * reachable. A timeout does not establish that zero frames decoded first.
 */
export async function verifyStreamPlaysInMpv(
  input: PlaybackInput & {
    readonly mpvBinary?: string;
  },
): Promise<MpvPlaybackVerifyResult> {
  const mpvBinary = input.mpvBinary ?? Bun.which("mpv") ?? "mpv";
  if (!Bun.which(mpvBinary) && mpvBinary === "mpv") {
    return {
      ok: false,
      exitCode: null,
      reason: "mpv missing on PATH",
      frames: 0,
      durationMs: 0,
      timeToFirstFrameMs: null,
    };
  }
  return withPrivateMpvRequest(input, undefined, (args, stdin) =>
    runMpv(input, mpvBinary, args, stdin),
  );
}

type PngOutput = { readonly directory: string; readonly youtubeFormat?: string };

async function withPrivateMpvRequest<T>(
  input: PlaybackInput,
  png: PngOutput | undefined,
  run: (args: string[], stdin: Blob) => Promise<T>,
): Promise<T> {
  const { args, conf } = buildMpvPlaybackRequest(input, png);
  const dir = conf ? await createPrivateTempDir("playback-verify") : null;
  try {
    if (dir) {
      const path = join(dir, "request.conf");
      await writeFile(path, conf, { mode: 0o600, flag: "wx" });
      args.push(`--include=${path}`);
    }
    return await run(args, new Blob([input.url, "\n"]));
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}

async function runMpv(
  input: PlaybackInput,
  mpvBinary: string,
  args: string[],
  stdin: Blob,
): Promise<MpvPlaybackVerifyResult> {
  const timeoutMs = input.timeoutMs ?? 20_000;
  const startedAt = performance.now();
  const elapsedMs = () => Math.max(0, Math.round(performance.now() - startedAt));
  const frameTracker = createMpvDecodedFrameTracker(
    performance.now,
    input.youtube4kFormat !== undefined,
  );
  const stdoutSink = frameTracker.sink();
  const stderrSink = frameTracker.sink();
  const proc = Bun.spawn([mpvBinary, ...args], {
    env: scrubbedChildEnv(),
    stdin,
    stdout: "pipe",
    stderr: "pipe",
  });

  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const readStdout = collectStreamOutput(proc.stdout, stdoutChunks, (chunk) =>
    stdoutSink.feed(chunk),
  );
  const readStderr = collectStreamOutput(proc.stderr, stderrChunks, (chunk) =>
    stderrSink.feed(chunk),
  );

  const outcome = await waitForMpv(proc, timeoutMs);
  const finishOutput = async () => {
    await Promise.all([readStdout, readStderr]);
    frameTracker.finish();
    return {
      decodedFrames: frameTracker.count,
      timeToFirstFrameMs:
        frameTracker.firstFrameAt === null
          ? null
          : Math.max(0, Math.round(frameTracker.firstFrameAt - startedAt)),
    };
  };

  if (outcome.type === "timeout") {
    const outputEvidence = await finishOutput();
    return {
      ok: false,
      exitCode: null,
      frames: outputEvidence.decodedFrames,
      durationMs: elapsedMs(),
      timeToFirstFrameMs: outputEvidence.timeToFirstFrameMs,
      reason: "mpv verify timed out before confirming the frame budget",
    };
  }

  const outputEvidence = await finishOutput();
  const decodedFrames = outputEvidence.decodedFrames;
  const requiredFrames = input.frames ?? 30;
  if (outcome.code === 0 && decodedFrames >= requiredFrames) {
    return {
      ok: true,
      exitCode: 0,
      frames: decodedFrames,
      durationMs: elapsedMs(),
      timeToFirstFrameMs: outputEvidence.timeToFirstFrameMs,
      mediaSeconds: readMediaSeconds(`${stdoutChunks.join("")}\n${stderrChunks.join("")}`),
    };
  }
  if (outcome.code === 0) {
    return {
      ok: false,
      exitCode: 0,
      frames: decodedFrames,
      durationMs: elapsedMs(),
      timeToFirstFrameMs: outputEvidence.timeToFirstFrameMs,
      reason: `mpv exited 0 after decoding ${decodedFrames}/${requiredFrames} frames before EOF`,
    };
  }
  return {
    ok: false,
    exitCode: outcome.code,
    frames: decodedFrames,
    durationMs: elapsedMs(),
    timeToFirstFrameMs: outputEvidence.timeToFirstFrameMs,
    reason:
      redactedMpvOutput(stdoutChunks.join("") + "\n" + stderrChunks.join("")) ||
      `mpv exited with code ${outcome.code}`,
  };
}

/** PNG evidence is the artifact. Never pass raw decoder output to the audit report. */
export async function captureMpvFrame(mpv: string, input: PlaybackInput, png: PngOutput) {
  return withPrivateMpvRequest(input, png, (args, stdin) => {
    const proc = Bun.spawn([mpv, ...args], {
      env: scrubbedChildEnv(),
      stdin,
      stdout: "ignore",
      stderr: "ignore",
    });
    return waitForMpv(proc, input.timeoutMs ?? 45_000);
  });
}

async function waitForMpv(proc: Pick<Bun.Subprocess, "exited" | "kill">, timeoutMs: number) {
  const exitPromise = proc.exited.then((code) => ({ type: "exit" as const, code }));
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<{ type: "timeout" }>((resolve) => {
    timeoutHandle = setTimeout(() => resolve({ type: "timeout" }), timeoutMs);
  });
  const outcome = await Promise.race([exitPromise, timeoutPromise]);
  if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);

  if (outcome.type === "timeout") {
    // SIGTERM alone is a request, not a guarantee. An mpv wedged on a stalled
    // socket can ignore it, and because output stays open while the process
    // lives, waiting on its streams would otherwise hang past the deadline.
    try {
      proc.kill("SIGTERM");
    } catch {
      // Already exited between the race and the kill.
    }
    const exitedInGrace = await Promise.race([
      proc.exited.then(() => true),
      Bun.sleep(MPV_SIGTERM_GRACE_MS).then(() => false),
    ]);
    if (!exitedInGrace) {
      try {
        proc.kill("SIGKILL");
      } catch {
        // Exited during the grace period.
      }
    }
    await proc.exited;
  }
  return outcome;
}
