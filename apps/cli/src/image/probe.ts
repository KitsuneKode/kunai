import { debugImage } from "./debug";
import {
  canUseTmuxPassthrough,
  isTmuxPane,
  readTmuxGraphicsContext,
  tmuxClientHasKitty,
  wrapTmuxPassthrough,
  type TmuxGraphicsContext,
} from "./tmux";

/**
 * What the terminal said it can do, rather than what its name suggests.
 *
 * Environment variables cannot express "this build supports sixel", so
 * name-based detection has to guess, and it guessed conservatively: Windows
 * Terminal gained sixel in 1.22 but nothing in the environment reports a
 * version, so every Windows Terminal user was given the half-block fallback.
 * Asking the terminal directly is what chafa, timg, and yazi all do.
 */
export type TerminalGraphicsSupport = {
  readonly sixel: boolean;
  readonly sixelColorRegisters?: number;
  readonly kittyGraphics: boolean;
  readonly kittyQueryAccepted?: true;
  readonly kittyPlaceholders?: boolean;
  /** The terminal draws text at several times its size (Kitty's OSC 66). */
  readonly textSizing?: true;
  readonly tmux?: TmuxGraphicsContext;
};

const KITTY_PLACEHOLDER_QUERY = "\x1b_Ga=q,i=31,e=T,U=1\x1b\\";
const SIXEL_COLOR_REGISTER_QUERY = "\x1b[?1;1;0S";
const MAX_GRAPHICS_REPLY_LENGTH = 4096;

function postersDisabled(env: NodeJS.ProcessEnv): boolean {
  return (
    /^(0|false)$/i.test(env.KUNAI_POSTER ?? "") ||
    env.KUNAI_IMAGE_PROTOCOL?.trim().toLowerCase() === "none"
  );
}

function canQuerySixelColorRegisters(env: NodeJS.ProcessEnv): boolean {
  return (
    isTmuxPane(env) || (!isWindowsConsoleEnv(env) && /^(?:xterm|foot)(?:-|$)/i.test(env.TERM ?? ""))
  );
}

function hasKittyPlaceholderReply(reply: string): boolean {
  // oxlint-disable-next-line eslint/no-control-regex -- reply contains literal ESC
  const keys = /\x1b_G([^;\x1b]+);OK\x1b\\/.exec(reply)?.[1]?.split(",");
  return !!keys?.includes("i=31") && keys.includes("e=T") && keys.includes("U=1");
}

/** Asks for the terminal's name and version. Kitty has no other way to say which it is. */
const VERSION_QUERY = "\x1b[>q";
/** The first Kitty release with the text sizing protocol. */
const TEXT_SIZING_VERSION = [0, 40] as const;

/**
 * Ghostty and others accept the sequence and draw nothing, so support is only
 * believed from Kitty naming itself with a new enough version.
 */
export function supportsTextSizing(reply: string): boolean {
  // oxlint-disable-next-line eslint/no-control-regex -- the terminal reply contains a literal ESC
  const version = /\x1bP>\|kitty\((\d+)\.(\d+)/.exec(reply);
  if (!version) return false;
  const major = Number(version[1]);
  return (
    major > TEXT_SIZING_VERSION[0] ||
    (major === TEXT_SIZING_VERSION[0] && Number(version[2]) >= TEXT_SIZING_VERSION[1])
  );
}

function asksForVersion(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.KITTY_WINDOW_ID) || env.TERM === "xterm-kitty";
}

/** Primary Device Attributes. A conforming terminal replies `ESC [ ? … c`. */
const DA1_QUERY = "[c";

/**
 * Kitty graphics support query. Sent *before* DA1 so the DA1 reply acts as a
 * terminator: a terminal that ignores this one still answers DA1, so the probe
 * always ends on a real reply rather than on the timeout.
 */
const KITTY_QUERY = "_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\\";

/**
 * Attribute `4` in a DA1 reply means sixel. The reply is
 * `ESC [ ? <ps> ; <ps> ; … c`, so match the parameter list and look for an
 * exact `4` — a substring test would also match `14` or `40`.
 */
export function parseDeviceAttributes(reply: string): TerminalGraphicsSupport {
  // oxlint-disable-next-line eslint/no-control-regex -- the terminal reply contains a literal ESC
  const da1 = /\[\?([0-9;]*)c/.exec(reply);
  const sixel = da1?.[1] ? da1[1].split(";").includes("4") : false;

  // Kitty answers `ESC _ G i=31;OK ESC \`. Any `;OK` response to our id counts;
  // an error response (`;EBADF` and friends) means the protocol is understood
  // but the payload was rejected, which still proves support.
  // oxlint-disable-next-line eslint/no-control-regex -- the terminal reply contains a literal ESC
  const kittyGraphics = /_G[^]*;(OK|E[A-Z]+)/.test(reply);

  // Match the image id of our actual pixel probe. An error is insufficient
  // evidence to send Kitty uploads to a partial-protocol terminal.
  // oxlint-disable-next-line eslint/no-control-regex -- reply contains literal ESC
  const accepted = /\x1b_Gi=31;OK\x1b\\/.test(reply);
  return accepted ? { sixel, kittyGraphics, kittyQueryAccepted: true } : { sixel, kittyGraphics };
}

/** True when it is safe to write escape bytes and read a reply. */
export function canProbeTerminal(
  env: NodeJS.ProcessEnv = process.env,
  stdin: { isTTY?: boolean } = process.stdin,
  stdout: { isTTY?: boolean } = process.stdout,
): boolean {
  // Writing a query to a non-TTY dumps escape bytes into the user's pipe.
  if (!stdin.isTTY || !stdout.isTTY) return false;
  if (postersDisabled(env) || /^(0|false)$/i.test(env.KUNAI_IMAGE_PROBE ?? "")) {
    return false;
  }
  // CI never has a terminal worth asking, and `dumb` cannot answer.
  if (env.CI) return false;
  if (env.TERM === "dumb") return false;

  // A missing TERM is normal on Windows — it is a Unix convention that neither
  // Windows Terminal nor PowerShell sets — so it cannot mean "not worth
  // asking" there. Gating on it is why the probe never ran on Windows at all:
  // sixel and kitty both came back false by default and every Windows user got
  // the half-block fallback, no matter how capable their terminal was.
  if (!env.TERM) return isWindowsConsoleEnv(env);

  return true;
}

/**
 * How long to wait for the DA1 reply before giving up.
 *
 * This budget decides poster quality, not just detection latency. When the probe
 * times out, Windows Terminal falls back to half-block — the chunky
 * two-pixels-per-cell renderer — even on 1.22+ where sixel is supported and
 * chafa is installed, because name-based detection cannot know the version and
 * refuses to guess. Windows consoles round-trip the query through conhost and
 * answer noticeably slower than a Unix pty, and 100 ms was tight enough to lose
 * the race on a cold start. Paid once per process, and only when the terminal
 * really has nothing to say.
 */
function defaultProbeTimeoutMs(): number {
  return process.platform === "win32" ? 400 : 100;
}

/** Windows consoles that speak VT sequences and can therefore answer a query. */
function isWindowsConsoleEnv(env: NodeJS.ProcessEnv): boolean {
  return env.OS === "Windows_NT" || env.WT_SESSION !== undefined || env.ConEmuANSI !== undefined;
}

let probed: TerminalGraphicsSupport | null = null;

interface ProbeInput {
  readonly isTTY?: boolean;
  readonly isRaw?: boolean;
  setRawMode?(mode: boolean): void;
  resume(): void;
  pause(): void;
  on(event: "data", listener: (chunk: Buffer | string) => void): void;
  off(event: "data", listener: (chunk: Buffer | string) => void): void;
}

interface ProbeOutput {
  readonly isTTY?: boolean;
  write(text: string): void;
}

export function getProbedGraphicsSupport(): TerminalGraphicsSupport | null {
  return probed;
}

/**
 * Ask the terminal what it supports, once, before the Ink tree mounts.
 *
 * Never throws and never leaves the terminal in raw mode: a probe that broke
 * stdin would be far worse than a missing poster. Resolves null when the
 * terminal does not answer within the deadline, which leaves the existing
 * name-based detection in charge.
 */
export async function probeTerminalGraphics(
  options: {
    readonly timeoutMs?: number;
    readonly stdin?: ProbeInput;
    readonly stdout?: ProbeOutput;
    readonly env?: NodeJS.ProcessEnv;
    readonly tmux?: TmuxGraphicsContext;
  } = {},
): Promise<TerminalGraphicsSupport | null> {
  const env = options.env ?? process.env;
  const stdin = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;

  if (probed) return probed;
  const tmux = options.tmux;
  const fallback = tmux ? { tmux, sixel: false, kittyGraphics: false } : null;
  if (!canProbeTerminal(env, stdin, stdout)) return fallback;
  const inTmux = isTmuxPane(env);
  const wrapped = inTmux && canUseTmuxPassthrough(env, tmux) && !tmuxClientHasKitty(tmux);
  const query = inTmux
    ? wrapped
      ? wrapTmuxPassthrough(KITTY_PLACEHOLDER_QUERY)
      : ""
    : asksForVersion(env)
      ? VERSION_QUERY + KITTY_QUERY
      : KITTY_QUERY;

  const wasRaw = stdin.isRaw === true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onData: ((chunk: Buffer | string) => void) | undefined;

  try {
    return await new Promise<TerminalGraphicsSupport | null>((resolve) => {
      let buffer = "";
      let settled = false;
      const finish = (value: TerminalGraphicsSupport | null): void => {
        if (settled) return;
        settled = true;
        // The `settled` latch above makes this reachable exactly once; the rule
        // is syntactic and cannot see it.
        // oxlint-disable-next-line no-multiple-resolved
        resolve(value);
      };

      let answer: TerminalGraphicsSupport | null = fallback;
      let requestedColorRegisters = false;
      onData = (chunk) => {
        if (settled) return;
        if (buffer.length + chunk.length > MAX_GRAPHICS_REPLY_LENGTH) {
          finish(answer);
          return;
        }
        buffer += Buffer.isBuffer(chunk) ? chunk.toString("latin1") : chunk;
        // The DA1 reply terminates the exchange; replies can arrive split
        // across reads, so only settle once the terminator is present.
        // oxlint-disable-next-line eslint/no-control-regex -- the terminal reply contains a literal ESC
        const da1 = /\[\?[0-9;]*c/.test(buffer);
        if (!da1) return;
        const parsed = parseDeviceAttributes(buffer);
        const placeholders = wrapped && hasKittyPlaceholderReply(buffer);
        answer = inTmux
          ? {
              sixel: parsed.sixel,
              kittyGraphics: placeholders,
              kittyPlaceholders: placeholders,
              tmux,
            }
          : supportsTextSizing(buffer)
            ? { ...parsed, textSizing: true }
            : parsed;
        if (answer.sixel && !requestedColorRegisters && canQuerySixelColorRegisters(env)) {
          requestedColorRegisters = true;
          try {
            stdout.write(SIXEL_COLOR_REGISTER_QUERY);
          } catch {
            finish(answer);
            return;
          }
        }
        if (requestedColorRegisters) {
          // oxlint-disable-next-line eslint/no-control-regex -- reply contains literal ESC
          const registers = /\x1b\[\?1;([0-3]);(\d+)S/.exec(buffer);
          if (!registers) return;
          const count = Number(registers[2]);
          if (registers[1] === "0" && Number.isSafeInteger(count) && count > 0) {
            answer = { ...answer, sixelColorRegisters: count };
          }
        }
        if (!wrapped || placeholders) finish(answer);
      };

      if (!wasRaw) stdin.setRawMode?.(true);
      stdin.on("data", onData);
      stdin.resume();

      // A terminal that answers nothing must cost this once, not block startup.
      timer = setTimeout(() => finish(answer), options.timeoutMs ?? defaultProbeTimeoutMs());
      stdout.write(query + DA1_QUERY);
    });
  } catch (error) {
    debugImage(`Terminal graphics probe failed: ${String(error)}`);
    return fallback;
  } finally {
    clearTimeout(timer);
    if (onData) stdin.off("data", onData);
    try {
      if (!wasRaw) stdin.setRawMode?.(false);
    } finally {
      stdin.pause();
    }
  }
}

/** Run the probe once and remember it for `detectImageCapability`. */
export async function initTerminalGraphicsProbe(options?: {
  readonly timeoutMs?: number;
}): Promise<TerminalGraphicsSupport | null> {
  if (!process.stdin.isTTY || !process.stdout.isTTY || postersDisabled(process.env)) return null;
  const tmux = await readTmuxGraphicsContext(process.env);
  const result = await probeTerminalGraphics({ ...options, tmux });
  if (result) {
    probed = result;
    debugImage(`Terminal graphics probe: sixel=${result.sixel} kitty=${result.kittyGraphics}`);
  }
  return result;
}

export const __testing = {
  reset: (): void => {
    probed = null;
  },
  setProbed: (value: TerminalGraphicsSupport | null): void => {
    probed = value;
  },
};
