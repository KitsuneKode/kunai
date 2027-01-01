/**
 * How the page reaches the world outside it. The page may not set headers such
 * as `Referer` or read other sites' answers; the Scriptable script around it
 * can do both. The page queues questions, the script takes them one by one
 * (`next`) and gives the answers back (`reply`).
 */

export type Question =
  | {
      readonly fetch: {
        readonly url: string;
        readonly method: string;
        readonly headers: Readonly<Record<string, string>>;
        /** Base64. */
        readonly body?: string;
        readonly follow: boolean;
      };
    }
  | { readonly read: string }
  | { readonly write: string; readonly data: string }
  | { readonly open: string }
  | { readonly closed: true };

export type Answer = {
  readonly status: number;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly headers: Readonly<Record<string, string>>;
  readonly url: string;
};

type Waiting = {
  readonly done: (answer: Answer) => void;
  readonly failed: (error: Error) => void;
};

const waiting = new Map<number, Waiting>();
const questions = new Map<number, string>();
let take: ((question: string) => void) | null = null;
let count = 0;

/** How long the script may stay away before the page takes it for stopped. */
const AWAY_SECONDS = 8;
/** How long an answer may take before the page checks that the script is still there. */
const CHECK_SECONDS = 5;
/** Not a question: a script that is there takes it and comes back for the next one. */
const STILL_THERE = JSON.stringify({ id: 0, here: true });
let quiet = 0;
let handed = false;
let ticking: ReturnType<typeof setInterval> | undefined;
let stop = new AbortController();
const returns = new Set<() => void>();

/**
 * iOS ends the script when it was started from a Shortcut, or after a while in the
 * background, and leaves the page on the screen. Every question would then wait for good.
 */
export const scriptStopped = (): AbortSignal => stop.signal;

/** Calls `back` each time a script that was stopped is there again. */
export function onScriptBack(back: () => void): void {
  returns.add(back);
}

/**
 * The script comes back for the next question at once, so staying away means it is gone.
 * Counted in ticks: a phone that slept fires one of them, where a clock would say hours.
 */
function watch(): void {
  ticking ??= setInterval(() => {
    quiet += 1;
    if (handed) {
      if (quiet >= AWAY_SECONDS) giveUp();
    } else if (waiting.size === 0) rest();
    // It may have stopped after it came back, with an answer still to give.
    else if (quiet >= CHECK_SECONDS) give(STILL_THERE);
  }, 1_000);
}

function rest(): void {
  clearInterval(ticking);
  ticking = undefined;
}

function giveUp(): void {
  rest();
  handed = false;
  questions.clear();
  stop.abort(new Error("iOS stopped the script"));
  for (const { failed } of waiting.values()) failed(new TypeError("The script was stopped"));
  waiting.clear();
}

function give(question: string): void {
  if (!take) return;
  const taker = take;
  take = null;
  quiet = 0;
  handed = true;
  watch();
  taker(question);
}

function hand(): void {
  if (!take) return;
  const next = questions.entries().next();
  if (next.done) return;
  const [id, question] = next.value;
  questions.delete(id);
  give(question);
}

export function ask(question: Question, signal?: AbortSignal): Promise<Answer> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (stop.signal.aborted) return Promise.reject(new TypeError("The script was stopped"));
  count += 1;
  const id = count;
  return new Promise((done, failed) => {
    const encoded = JSON.stringify({ id, ...question });
    const abort = () => {
      questions.delete(id);
      waiting.delete(id);
      failed(signal?.reason);
    };
    signal?.addEventListener("abort", abort, { once: true });
    const cleanup = () => signal?.removeEventListener("abort", abort);
    waiting.set(id, {
      done(answer) {
        cleanup();
        done(answer);
      },
      failed(error) {
        cleanup();
        failed(error);
      },
    });
    questions.set(id, encoded);
    hand();
  });
}

/** What the script calls. Kept to plain text and numbers, which is all that crosses. */
export const scriptSide = {
  /** Set once there is something to finish. */
  close(): void {},
  next(taker: (question: string) => void): void {
    quiet = 0;
    handed = false;
    take = taker;
    const wasStopped = stop.signal.aborted;
    if (wasStopped) stop = new AbortController();
    hand();
    if (wasStopped) for (const back of returns) back();
  },
  reply(
    id: number,
    status: number,
    data: string,
    headers: Readonly<Record<string, string>>,
    url: string,
  ): void {
    const pending = waiting.get(id);
    if (!pending) return;
    waiting.delete(id);
    try {
      pending.done({ status, bytes: fromBase64(data), headers, url });
    } catch {
      pending.failed(new TypeError("Unreadable script reply"));
    }
  },
  fail(id: number, reason: string): void {
    waiting.get(id)?.failed(new TypeError(reason));
    waiting.delete(id);
  },
};

export function fromBase64(data: string): Uint8Array<ArrayBuffer> {
  const text = atob(data);
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index);
  return bytes;
}

export function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  // A call takes a limited number of arguments.
  for (let from = 0; from < bytes.length; from += 0x8000)
    parts.push(String.fromCharCode(...bytes.subarray(from, from + 0x8000)));
  return btoa(parts.join(""));
}
