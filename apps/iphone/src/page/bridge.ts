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
const questions: string[] = [];
let take: ((question: string) => void) | null = null;
let count = 0;

/** How long the script may stay away before the page takes it for stopped. */
const AWAY_SECONDS = 8;
let away: ReturnType<typeof setInterval> | undefined;
let stop = new AbortController();

/**
 * iOS ends the script when it was started from a Shortcut, or after a while in the
 * background, and leaves the page on the screen. Every question would then wait for good.
 */
export const scriptStopped = (): AbortSignal => stop.signal;

/**
 * The script comes back for the next question at once, so staying away means it is gone.
 * Counted in ticks: a phone that slept fires one of them, where a clock would say hours.
 */
function expectBack(): void {
  let left = AWAY_SECONDS;
  clearInterval(away);
  away = setInterval(() => {
    left -= 1;
    if (left > 0) return;
    clearInterval(away);
    questions.length = 0;
    stop.abort(new Error("iOS stopped the script"));
    for (const { failed } of waiting.values()) failed(new TypeError("The script was stopped"));
    waiting.clear();
  }, 1_000);
}

function hand(): void {
  if (!take || questions.length === 0) return;
  const taker = take;
  take = null;
  expectBack();
  taker(questions.shift() ?? "");
}

export function ask(question: Question): Promise<Answer> {
  if (stop.signal.aborted) return Promise.reject(new TypeError("The script was stopped"));
  count += 1;
  const id = count;
  return new Promise((done, failed) => {
    waiting.set(id, { done, failed });
    questions.push(JSON.stringify({ id, ...question }));
    hand();
  });
}

/** What the script calls. Kept to plain text and numbers, which is all that crosses. */
export const scriptSide = {
  /** Set once there is something to finish. */
  close(): void {},
  next(taker: (question: string) => void): void {
    clearInterval(away);
    if (stop.signal.aborted) stop = new AbortController();
    take = taker;
    hand();
  },
  reply(
    id: number,
    status: number,
    data: string,
    headers: Readonly<Record<string, string>>,
    url: string,
  ): void {
    waiting.get(id)?.done({ status, bytes: fromBase64(data), headers, url });
    waiting.delete(id);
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
