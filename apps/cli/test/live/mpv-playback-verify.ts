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

export type MpvPlaybackHeaders = Record<string, string>;

export type MpvPlaybackVerifyResult =
  | { readonly ok: true; readonly exitCode: number; readonly frames: number }
  | {
      readonly ok: false;
      readonly exitCode: number | null;
      readonly reason: string;
      readonly frames: number;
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
    "--term-status-msg=KUNAI_FRAME:${estimated-frame-number}",
    `--frames=${input.frames ?? 30}`,
    "--cache=yes",
  ];
  if (referer) args.push(`--referrer=${sanitizeMpvArg(referer)}`);
  if (userAgent) args.push(`--user-agent=${sanitizeMpvArg(userAgent)}`);
  if (extraFields.length > 0)
    args.push(`--http-header-fields=${sanitizeMpvArg(extraFields.join(","))}`);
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
    return arg;
  });
}

function redactReason(reason: string): string {
  return reason
    .replace(/https?:\/\/[^\s"'\\]+/gi, "https://REDACTED")
    .replace(/\/tmp\/[^\s"'\\]+/gi, "/tmp/REDACTED")
    .slice(0, 500);
}

/**
 * Count distinct frame numbers mpv reported through `--term-status-msg`.
 * `--frames=N` is only a stop request: mpv still exits 0 when EOF reaches it
 * first, so the exit code alone cannot prove the budget was decoded.
 */
export function countMpvDecodedFrames(stdout: string): number {
  const frames = new Set<number>();
  for (const match of stdout.matchAll(/KUNAI_FRAME:(\d+)/g)) {
    const frame = Number(match[1]);
    if (Number.isSafeInteger(frame)) frames.add(frame);
  }
  return frames.size;
}

async function collectStreamOutput(
  stream: ReadableStream<Uint8Array>,
  chunks: string[],
): Promise<void> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(new TextDecoder().decode(value));
    }
  } catch {
    // Process output is diagnostic evidence; a read failure must not hang verification.
  } finally {
    reader.releaseLock();
  }
}

/**
 * Spawn headless mpv and wait for decode. Success requires exit 0 and at
 * least `frames` distinct decoded-frame reports. Non-zero exit, a short EOF,
 * or a timeout kill is a failed playback qualification even if the HTTP probe
 * was reachable. A timeout does not establish that zero frames decoded before
 * the deadline.
 */
export async function verifyStreamPlaysInMpv(input: {
  readonly mpvBinary?: string;
  readonly url: string;
  readonly headers?: MpvPlaybackHeaders;
  readonly frames?: number;
  readonly timeoutMs?: number;
}): Promise<MpvPlaybackVerifyResult> {
  const mpvBinary = input.mpvBinary ?? Bun.which("mpv") ?? "mpv";
  if (!Bun.which(mpvBinary) && mpvBinary === "mpv") {
    return { ok: false, exitCode: null, reason: "mpv missing on PATH", frames: 0 };
  }
  const timeoutMs = input.timeoutMs ?? 20_000;
  const args = buildMpvPlaybackVerifyArgs(input);
  const proc = Bun.spawn([mpvBinary, ...args], { stdout: "pipe", stderr: "pipe" });

  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const readStdout = collectStreamOutput(proc.stdout, stdoutChunks);
  const readStderr = collectStreamOutput(proc.stderr, stderrChunks);

  const exitPromise = proc.exited.then((code) => ({ type: "exit" as const, code }));
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<{ type: "timeout" }>((resolve) => {
    timeoutHandle = setTimeout(() => resolve({ type: "timeout" }), timeoutMs);
  });
  const outcome = await Promise.race([exitPromise, timeoutPromise]);
  if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
  if (outcome.type === "timeout") {
    // SIGTERM alone is a request, not a guarantee. An mpv wedged on a stalled
    // socket can ignore it, and because stderr stays open while the process
    // lives, `await readStderr` would then never settle — the verifier would
    // hang past its own timeout. Escalate, then wait for the process before
    // waiting on its output.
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
    await Promise.all([readStdout, readStderr]);
    return {
      ok: false,
      exitCode: null,
      frames: countMpvDecodedFrames(stdoutChunks.join("")),
      reason: "mpv verify timed out before confirming the frame budget",
    };
  }
  await Promise.all([readStdout, readStderr]);
  const requiredFrames = input.frames ?? 30;
  const decodedFrames = countMpvDecodedFrames(stdoutChunks.join(""));
  if (outcome.code === 0 && decodedFrames >= requiredFrames) {
    return { ok: true, exitCode: 0, frames: decodedFrames };
  }
  if (outcome.code === 0) {
    return {
      ok: false,
      exitCode: 0,
      frames: decodedFrames,
      reason: `mpv exited 0 after decoding ${decodedFrames}/${requiredFrames} frames before EOF`,
    };
  }
  return {
    ok: false,
    exitCode: outcome.code,
    frames: decodedFrames,
    reason: redactReason(stderrChunks.join("").trim() || `mpv exited with code ${outcome.code}`),
  };
}
