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

import { existsSync, rmSync } from "node:fs";
import { connect } from "node:net";

import { isJsonNumber, isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

export type MpvPlaybackHeaders = Record<string, string>;

export type MpvPlaybackVerifyResult =
  | {
      readonly ok: true;
      readonly exitCode: number;
      readonly frames: number;
      readonly durationMs: number;
      readonly timeToFirstFrameMs: number | null;
      readonly seek?: MpvSeekVerifyResult;
      readonly tracks?: MpvTrackInventory;
    }
  | {
      readonly ok: false;
      readonly exitCode: number | null;
      readonly reason: string;
      readonly frames: number;
      readonly durationMs: number;
      readonly timeToFirstFrameMs: number | null;
      readonly seek?: MpvSeekVerifyResult;
      readonly tracks?: MpvTrackInventory;
    };

export type MpvTrackInventory = {
  readonly videoTracks: number;
  readonly audioTracks: number;
  readonly subtitleTracks: number;
  readonly audioLanguages: readonly string[];
  readonly subtitleLanguages: readonly string[];
  readonly selectedAudioLanguage: string | null;
  readonly selectedSubtitleLanguage: string | null;
};

export type MpvSeekVerifyResult = {
  readonly requestedSeconds: number | null;
  readonly acknowledged: boolean;
  readonly framesAfterSeek: number;
  readonly requiredPostSeekFrames: number;
  readonly error?: string;
};

function sanitizeMpvArg(value: string): string {
  return value.replace(/[\r\n]/g, "");
}

function pickHeader(headers: MpvPlaybackHeaders, ...names: string[]): string | undefined {
  for (const name of names) {
    const hit = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
    const value = hit?.[1]?.trim();
    if (value) return value;
  }
  return undefined;
}

/**
 * Pure arg builder — unit-tested without spawning mpv. Returns argv *after*
 * the binary so tests assert exact forwarding.
 */
export function buildMpvPlaybackVerifyArgs(input: {
  readonly url: string;
  readonly headers?: MpvPlaybackHeaders;
  readonly frames?: number;
  readonly timeoutMs?: number;
  readonly subtitles?: readonly string[];
  readonly ipcPath?: string;
  readonly frameBudget?: number;
}): string[] {
  const headers = input.headers ?? {};
  const referer = pickHeader(headers, "referer");
  const userAgent = pickHeader(headers, "user-agent");
  const origin = pickHeader(headers, "origin");
  const extraFields: string[] = [];
  if (origin && !origin.includes(",")) extraFields.push(`Origin: ${origin}`);
  for (const [name, raw] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (lower === "referer" || lower === "user-agent" || lower === "origin") continue;
    const value = raw?.trim();
    if (!value || value.includes(",")) continue;
    extraFields.push(`${name}: ${value}`);
  }

  const args = [
    "--no-config",
    "--force-window=no",
    "--vo=null",
    "--ao=null",
    `--frames=${input.frameBudget ?? input.frames ?? 30}`,
    "--cache=yes",
    "--msg-level=ffmpeg=debug",
    "--vf=lavfi=[showinfo]",
  ];
  if (referer) args.push(`--referrer=${sanitizeMpvArg(referer)}`);
  if (userAgent) args.push(`--user-agent=${sanitizeMpvArg(userAgent)}`);
  if (extraFields.length > 0)
    args.push(`--http-header-fields=${sanitizeMpvArg(extraFields.join(","))}`);
  for (const subtitle of input.subtitles ?? []) {
    const url = subtitle.trim();
    if (url) args.push(`--sub-file=${sanitizeMpvArg(url)}`);
  }
  if (input.ipcPath) args.push(`--input-ipc-server=${sanitizeMpvArg(input.ipcPath)}`);
  if (/mp4upload\.com$/i.test(safeHostname(input.url))) args.push("--tls-verify=no");
  args.push("--", input.url);
  return args;
}

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** How long mpv gets to honour SIGTERM before it is killed outright. */
const MPV_SIGTERM_GRACE_MS = 2_000;

/** Header names whose value is a credential and never belongs in a report. */
const CREDENTIAL_HEADER =
  /^(cookie|set-cookie|authorization|proxy-authorization|x-api-key|x-auth[\w-]*|x-access-token|x-token)$/i;

/** Query parameters that carry a signature or token rather than an identity. */
const SIGNED_QUERY_PARAM =
  /^(token|sig|signature|auth|auth_key|key|expire|expires|md5|hash|st|policy)$/i;

/**
 * Strip credentials from a URL while keeping the part a reviewer reads: the
 * host and path stay, signed query parameters are masked. `Referer` is evidence
 * about which page we claimed to be, so removing it wholesale would remove the
 * reason the report exists.
 */
function redactUrlish(value: string): string {
  try {
    const url = new URL(value);
    // Collect first, then write: mutating `searchParams` while iterating it is
    // undefined-ish territory, and a signed URL often repeats a parameter.
    const signed: string[] = [];
    for (const name of url.searchParams.keys()) {
      if (SIGNED_QUERY_PARAM.test(name)) signed.push(name);
    }
    for (const name of signed) url.searchParams.set(name, "REDACTED");
    const redacted = signed.length > 0;
    // Return the original when nothing was masked. `URL.toString()` normalises
    // (an empty path becomes `/`), and the report is read as a record of what
    // was actually sent — a value that differs from the wire is a wrong answer,
    // even cosmetically.
    return redacted ? url.toString() : value;
  } catch {
    return value;
  }
}

/**
 * Redacted argv shape for logs.
 *
 * Credential *values* never leave the spawn, but non-credential ones stay
 * readable on purpose: `Origin: …` in this report is what proved the Videasy
 * wings-CDN fix, and a blanket redaction would delete the evidence the report
 * is written to carry.
 */
export function redactMpvArgsForLog(args: readonly string[]): string[] {
  return args.map((arg) => {
    if (/^--http-header-fields=/i.test(arg)) {
      const [flag, ...rest] = arg.split("=");
      const fields = rest.join("=");
      const redacted = fields
        .split(",")
        .map((field) => {
          const separator = field.indexOf(":");
          if (separator < 0) return field;
          const name = field.slice(0, separator).trim();
          const value = field.slice(separator + 1).trim();
          if (CREDENTIAL_HEADER.test(name)) return `${name}: REDACTED`;
          return `${name}: ${redactUrlish(value)}`;
        })
        .join(",");
      return `${flag}=${redacted}`;
    }
    if (/^--referrer=/i.test(arg)) {
      const [flag, ...rest] = arg.split("=");
      return `${flag}=${redactUrlish(rest.join("="))}`;
    }
    if (/^--input-ipc-server=/i.test(arg)) return "--input-ipc-server=REDACTED";
    if (/^--sub-file=/i.test(arg)) return "--sub-file=REDACTED";
    return arg;
  });
}

function redactReason(reason: string): string {
  return reason
    .replace(/https?:\/\/[^\s"'\\]+/gi, "https://REDACTED")
    .replace(/\/tmp\/[^\s"'\\]+/gi, "/tmp/REDACTED")
    .slice(0, 500);
}

function redactedMpvOutput(output: string): string {
  // ffmpeg debug output is needed for showinfo frame evidence, but network
  // backends can also print request headers at that level. Those lines never
  // belong in an artifact, even after URL redaction.
  const withoutBackendDebug = output
    .split("\n")
    .filter((line) => {
      if (!line.trimStart().startsWith("[ffmpeg")) return true;
      const failureEvidence =
        /\b(?:HTTP error|HTTP\/\d(?:\.\d)?\s+\d{3}|connection (?:refused|reset)|timed out|could not resolve|certificate|ssl|failed to open)\b/i;
      const credentialEvidence =
        /\b(?:cookie|authorization|proxy-authorization|x-api-key|x-auth[\w-]*|token)\s*[:=]/i;
      return failureEvidence.test(line) && !credentialEvidence.test(line);
    })
    .join("\n");
  return redactReason(withoutBackendDebug.trim());
}

/**
 * Incremental decoded-frame observer. mpv writes showinfo lines while the
 * stream is still starting; feeding chunks live is what lets the verifier
 * measure time-to-first-decoded-frame instead of only total process duration.
 * Line fragments are buffered because process output is not line-aligned.
 */
export function createMpvDecodedFrameTracker(now: () => number = performance.now) {
  let buffered = "";
  let count = 0;
  let highestInGeneration = -1;
  let firstFrameAt: number | null = null;
  const seenInGeneration = new Set<number>();

  const observe = (text: string) => {
    for (const match of text.matchAll(/Parsed_showinfo_\d+: n:\s*(\d+)/g)) {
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

  return {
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

export function createMpvVerifyIpcPath(): string {
  const id = `${process.pid}-${crypto.randomUUID()}`;
  return process.platform === "win32"
    ? `\\\\.\\pipe\\kunai-mpv-verify-${id}`
    : `/tmp/kunai-mpv-verify-${id}.sock`;
}

export function buildMpvIpcMessage(
  command: readonly (string | number)[],
  requestId: number,
): string {
  return `${JSON.stringify({ command, request_id: requestId })}\n`;
}

export function buildMpvSeekIpcMessage(seconds: number): string {
  return buildMpvIpcMessage(["seek", seconds, "absolute"], 1);
}

type MpvIpcCommandResult = {
  readonly ok: boolean;
  readonly error?: string;
  readonly data?: JsonValue;
};

function sendMpvIpcCommandOnce(
  path: string,
  command: readonly (string | number)[],
  requestId: number,
): Promise<MpvIpcCommandResult> {
  return new Promise((resolve) => {
    const socket = connect(path);
    let buffered = "";
    let settled = false;
    const finish = (ok: boolean, error?: string, data?: JsonValue) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve({
        ok,
        ...(error === undefined ? null : { error }),
        ...(data === undefined ? null : { data }),
      });
    };
    const timer = setTimeout(() => finish(false, "mpv IPC reply timed out"), 2_000);
    socket.once("error", (error) => finish(false, error.message));
    socket.once("connect", () => socket.write(buildMpvIpcMessage(command, requestId)));
    socket.on("data", (chunk) => {
      buffered += chunk.toString("utf8");
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        let parsed: JsonValue;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        if (!isJsonObject(parsed) || parsed.request_id !== requestId) continue;
        const ok = parsed.error === "success";
        finish(ok, ok ? undefined : line.slice(0, 240), parsed.data);
      }
    });
    socket.once("close", () => {
      if (!settled) finish(false, "mpv IPC socket closed before the reply");
    });
  });
}

async function sendMpvIpcCommand(
  path: string,
  command: readonly (string | number)[],
  requestId: number,
): Promise<MpvIpcCommandResult> {
  const deadline = Date.now() + 2_000;
  let lastError = "mpv IPC socket was not ready";
  while (Date.now() < deadline) {
    const result = await sendMpvIpcCommandOnce(path, command, requestId);
    if (result.ok) return result;
    lastError = result.error ?? lastError;
    await Bun.sleep(50);
  }
  return { ok: false, error: lastError };
}

async function readMpvDurationSeconds(path: string): Promise<number | null> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = await sendMpvIpcCommand(path, ["get_property", "duration"], 2);
    if (result.ok && isJsonNumber(result.data) && result.data > 0) return result.data;
    await Bun.sleep(100);
  }
  return null;
}

function uniqueSorted(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort();
}

export function parseMpvTrackInventory(data: JsonValue | undefined): MpvTrackInventory | null {
  if (!Array.isArray(data)) return null;
  let videoTracks = 0;
  let audioTracks = 0;
  let subtitleTracks = 0;
  const audioLanguages: string[] = [];
  const subtitleLanguages: string[] = [];
  let selectedAudioLanguage: string | null = null;
  let selectedSubtitleLanguage: string | null = null;
  for (const item of data) {
    if (!isJsonObject(item)) continue;
    const language = isJsonString(item.lang) ? item.lang : null;
    if (item.type === "video") videoTracks += 1;
    if (item.type === "audio") {
      audioTracks += 1;
      if (language) audioLanguages.push(language);
      if (item.selected === true) selectedAudioLanguage = language;
    }
    if (item.type === "sub") {
      subtitleTracks += 1;
      if (language) subtitleLanguages.push(language);
      if (item.selected === true) selectedSubtitleLanguage = language;
    }
  }
  return {
    videoTracks,
    audioTracks,
    subtitleTracks,
    audioLanguages: uniqueSorted(audioLanguages),
    subtitleLanguages: uniqueSorted(subtitleLanguages),
    selectedAudioLanguage,
    selectedSubtitleLanguage,
  };
}

async function readMpvTrackInventory(path: string): Promise<MpvTrackInventory | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await sendMpvIpcCommand(path, ["get_property", "track-list"], 3);
    const inventory = parseMpvTrackInventory(result.data);
    if (result.ok && inventory) return inventory;
    await Bun.sleep(100);
  }
  return null;
}

async function sendMpvSeekCommand(
  path: string,
  seconds: number,
): Promise<{ readonly ok: boolean; readonly error?: string }> {
  const result = await sendMpvIpcCommand(path, ["seek", seconds, "absolute"], 1);
  return { ok: result.ok, ...(result.error === undefined ? null : { error: result.error }) };
}

function cleanupMpvVerifyIpcPath(path: string | undefined): void {
  if (!path || process.platform === "win32") return;
  try {
    if (existsSync(path)) rmSync(path);
  } catch {
    // Socket cleanup is best-effort; playback evidence is already decided.
  }
}

/**
 * Spawn headless mpv with ffmpeg's `showinfo` video filter and count the
 * distinct decoded frames that enter the filter chain. Success requires exit 0
 * and at least `frames` observed decoded frames. Non-zero exit, a short EOF, or
 * a timeout kill is a failed playback qualification even if the HTTP probe was
 * reachable. A timeout does not establish that zero frames decoded first.
 */
export async function verifyStreamPlaysInMpv(input: {
  readonly mpvBinary?: string;
  readonly url: string;
  readonly headers?: MpvPlaybackHeaders;
  readonly frames?: number;
  readonly timeoutMs?: number;
  readonly seekSeconds?: number;
  readonly seekFraction?: number;
  readonly postSeekFrames?: number;
  readonly ipcPath?: string;
  readonly subtitles?: readonly string[];
}): Promise<MpvPlaybackVerifyResult> {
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
  const timeoutMs = input.timeoutMs ?? 20_000;
  const requiredFrames = input.frames ?? 30;
  const seekSeconds = input.seekSeconds;
  const seekFraction = input.seekFraction;
  const seekRequested = seekSeconds !== undefined || seekFraction !== undefined;
  const postSeekFrames = seekRequested ? (input.postSeekFrames ?? 8) : 0;
  const frameBudget = requiredFrames + postSeekFrames;
  const ipcPath = seekRequested ? (input.ipcPath ?? createMpvVerifyIpcPath()) : undefined;
  const args = buildMpvPlaybackVerifyArgs({ ...input, ipcPath, frameBudget });
  const startedAt = performance.now();
  const elapsedMs = () => Math.max(0, Math.round(performance.now() - startedAt));
  const frameTracker = createMpvDecodedFrameTracker();
  const proc = Bun.spawn([mpvBinary, ...args], { stdout: "pipe", stderr: "pipe" });
  const seekAttempt =
    seekRequested && ipcPath
      ? (async () => {
          for (;;) {
            if (frameTracker.count >= requiredFrames) break;
            const exited = await Promise.race([
              proc.exited.then(() => true),
              Bun.sleep(10).then(() => false),
            ]);
            if (exited) {
              return {
                acknowledged: false,
                error: "mpv exited before the initial frame budget, so no seek was sent",
                framesAtSeek: null,
                trackInventory: null,
              };
            }
          }
          const framesAtSeek = frameTracker.count;
          const trackInventory = await readMpvTrackInventory(ipcPath);
          let targetSeconds = seekSeconds ?? null;
          if (targetSeconds === null && seekFraction !== undefined) {
            const durationSeconds = await readMpvDurationSeconds(ipcPath);
            targetSeconds =
              durationSeconds === null ? null : Math.max(0, durationSeconds * seekFraction);
          }
          if (targetSeconds === null) {
            return {
              acknowledged: false,
              error: "mpv did not expose a finite duration for midpoint seek evidence",
              framesAtSeek,
              targetSeconds,
              trackInventory,
            };
          }
          const reply = await sendMpvSeekCommand(ipcPath, targetSeconds);
          return {
            acknowledged: reply.ok,
            error: reply.error,
            framesAtSeek,
            targetSeconds,
            trackInventory,
          };
        })()
      : null;

  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const readStdout = collectStreamOutput(proc.stdout, stdoutChunks, (chunk) =>
    frameTracker.feed(chunk),
  );
  const readStderr = collectStreamOutput(proc.stderr, stderrChunks, (chunk) =>
    frameTracker.feed(chunk),
  );

  const exitPromise = proc.exited.then((code) => ({ type: "exit" as const, code }));
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<{ type: "timeout" }>((resolve) => {
    timeoutHandle = setTimeout(() => resolve({ type: "timeout" }), timeoutMs);
  });
  const outcome = await Promise.race([exitPromise, timeoutPromise]);
  if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);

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

  const finishObservationEvidence = async (decodedFrames: number) => {
    if (!seekRequested) return { seek: undefined, tracks: undefined };
    const attempt = seekAttempt ? await seekAttempt : null;
    const framesAtSeek = attempt?.framesAtSeek ?? null;
    return {
      seek: {
        requestedSeconds: attempt?.targetSeconds ?? seekSeconds ?? null,
        acknowledged: attempt?.acknowledged === true,
        framesAfterSeek: framesAtSeek === null ? 0 : Math.max(0, decodedFrames - framesAtSeek),
        requiredPostSeekFrames: postSeekFrames,
        ...(attempt?.error === undefined ? null : { error: attempt.error }),
      },
      tracks: attempt?.trackInventory ?? undefined,
    };
  };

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
    const outputEvidence = await finishOutput();
    const observation = await finishObservationEvidence(outputEvidence.decodedFrames);
    const seek = observation.seek;
    const tracks = observation.tracks;
    cleanupMpvVerifyIpcPath(ipcPath);
    return {
      ok: false,
      exitCode: null,
      frames: outputEvidence.decodedFrames,
      durationMs: elapsedMs(),
      timeToFirstFrameMs: outputEvidence.timeToFirstFrameMs,
      ...(seek === undefined ? null : { seek }),
      ...(tracks === undefined ? null : { tracks }),
      reason: "mpv verify timed out before confirming the frame budget",
    };
  }

  const outputEvidence = await finishOutput();
  const decodedFrames = outputEvidence.decodedFrames;
  const observation = await finishObservationEvidence(decodedFrames);
  const seek = observation.seek;
  const tracks = observation.tracks;
  cleanupMpvVerifyIpcPath(ipcPath);
  const seekOk =
    seek === undefined ||
    (seek.acknowledged && seek.framesAfterSeek >= seek.requiredPostSeekFrames);
  if (outcome.code === 0 && decodedFrames >= frameBudget && seekOk) {
    return {
      ok: true,
      exitCode: 0,
      frames: decodedFrames,
      durationMs: elapsedMs(),
      timeToFirstFrameMs: outputEvidence.timeToFirstFrameMs,
      ...(seek === undefined ? null : { seek }),
      ...(tracks === undefined ? null : { tracks }),
    };
  }
  if (outcome.code === 0) {
    const seekFailure =
      seek === undefined || seekOk
        ? ""
        : `; seek evidence failed (acknowledged=${seek.acknowledged}, post-seek frames=${seek.framesAfterSeek}/${seek.requiredPostSeekFrames})`;
    return {
      ok: false,
      exitCode: 0,
      frames: decodedFrames,
      durationMs: elapsedMs(),
      timeToFirstFrameMs: outputEvidence.timeToFirstFrameMs,
      ...(seek === undefined ? null : { seek }),
      ...(tracks === undefined ? null : { tracks }),
      reason: `mpv exited 0 after decoding ${decodedFrames}/${frameBudget} frames before EOF${seekFailure}`,
    };
  }
  return {
    ok: false,
    exitCode: outcome.code,
    frames: decodedFrames,
    durationMs: elapsedMs(),
    timeToFirstFrameMs: outputEvidence.timeToFirstFrameMs,
    ...(seek === undefined ? null : { seek }),
    ...(tracks === undefined ? null : { tracks }),
    reason:
      redactedMpvOutput(stdoutChunks.join("") + stderrChunks.join("")) ||
      `mpv exited with code ${outcome.code}`,
  };
}
