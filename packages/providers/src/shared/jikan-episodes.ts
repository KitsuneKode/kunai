/**
 * MyAnimeList's episode list, read through Jikan (https://jikan.moe).
 *
 * Jikan serves 100 episodes a page and allows about 3 requests a second and 60
 * a minute, so One Piece is a dozen requests. Everything that wants this list
 * shares one client, so two readers never ask for the same page and together
 * they stay under the limit. A list is `complete` only when every page arrived:
 * a caller that marks episodes must not take a part for the whole.
 */
import { isJsonNumber, isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

import { TTLCache } from "./provider-cache";
import { createTimeoutSignal, sleepAbortable } from "./timeout-signal";

const JIKAN_BASE = "https://api.jikan.moe/v4";
const REQUEST_TIMEOUT_MS = 10_000;
/** Between two requests: 2.5 a second, under the limit of 3. */
const REQUEST_GAP_MS = 400;
/** Leaves room under 60 a minute for the app's other Jikan requests. */
const REQUESTS_PER_MINUTE = 50;
const MINUTE_MS = 60_000;
/** How long to wait after each "too many requests" before giving up. */
const RATE_LIMIT_WAITS_MS = [2_000, 5_000, 15_000] as const;
const SERVER_RETRY_WAIT_MS = 2_000;
/** After Jikan did not answer at all, nothing asks again for this long. */
const DOWN_PAUSE_MS = 3 * MINUTE_MS;
/** Guard against a list that never ends; reaching it leaves the list incomplete. */
const MAX_PAGES = 50;
const COMPLETE_TTL_MS = 24 * 60 * MINUTE_MS;
const PARTIAL_TTL_MS = 30 * MINUTE_MS;
const MAX_LISTS = 64;

export type JikanEpisode = {
  readonly number: number;
  readonly title?: string;
  /** The day it aired in Japan, YYYY-MM-DD. */
  readonly airDate?: string;
  readonly filler: boolean;
  readonly recap: boolean;
};

export type JikanEpisodeList = {
  readonly episodes: readonly JikanEpisode[];
  /** False when a page is missing. What did arrive is still right. */
  readonly complete: boolean;
};

export type JikanFetch = (url: string, init?: RequestInit) => Promise<Response>;

export type JikanEpisodeClientDeps = {
  readonly fetch?: JikanFetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
};

export type JikanEpisodeClient = {
  /**
   * Every episode MyAnimeList lists for one anime. Never throws. A list that
   * stopped half way goes on from there at the next call.
   */
  readonly load: (malId: number, fetchWith?: JikanFetch) => Promise<JikanEpisodeList>;
  readonly clearForTest: () => void;
};

type JikanPage = { readonly rows: readonly JikanEpisode[]; readonly hasNext: boolean };
type JikanProgress = { readonly episodes: readonly JikanEpisode[]; readonly nextPage: number };

const NOTHING: JikanEpisodeList = { episodes: [], complete: false };

function parseEpisode(row: JsonValue): JikanEpisode | null {
  if (!isJsonObject(row)) return null;
  const number = row.mal_id;
  if (!isJsonNumber(number) || !Number.isSafeInteger(number) || number < 1) return null;
  const title = isJsonString(row.title) ? row.title.trim() : "";
  const aired = row.aired;
  return {
    number,
    ...(title ? { title } : null),
    ...(isJsonString(aired) ? { airDate: aired.trim().slice(0, 10) } : null),
    filler: row.filler === true,
    recap: row.recap === true,
  };
}

function parsePage(payload: JsonValue): JikanPage | null {
  if (!isJsonObject(payload) || !Array.isArray(payload.data)) return null;
  const rows = payload.data.map(parseEpisode);
  const pagination = payload.pagination;
  return {
    rows: rows.filter((row) => row !== null),
    hasNext: isJsonObject(pagination) && pagination.has_next_page === true,
  };
}

function retryAfterMs(response: Response): number {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 60) * 1000 : 0;
}

export function createJikanEpisodeClient(deps: JikanEpisodeClientDeps = {}): JikanEpisodeClient {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => sleepAbortable(ms));
  const systemFetch: JikanFetch = deps.fetch ?? ((url, init) => fetch(url, init));
  const complete = new TTLCache<number, JikanEpisodeList>(COMPLETE_TTL_MS, {
    maxEntries: MAX_LISTS,
    now,
  });
  const partial = new TTLCache<number, JikanProgress>(PARTIAL_TTL_MS, {
    maxEntries: MAX_LISTS,
    now,
  });
  let sentAt: number[] = [];
  let downUntil = 0;
  let turn: Promise<void> = Promise.resolve();

  /** Requests leave one at a time, and never more in a minute than allowed. */
  const waitForSlot = async () => {
    const at = now();
    sentAt = sentAt.filter((sent) => at - sent < MINUTE_MS);
    const oldest = sentAt[0];
    const newest = sentAt.at(-1);
    const minuteWait =
      sentAt.length >= REQUESTS_PER_MINUTE && oldest !== undefined ? oldest + MINUTE_MS - at : 0;
    const gapWait = newest === undefined ? 0 : newest + REQUEST_GAP_MS - at;
    const wait = Math.max(minuteWait, gapWait);
    if (wait > 0) await sleep(wait);
    sentAt.push(now());
  };

  const requestPage = async (url: string, fetchWith: JikanFetch): Promise<JikanPage | null> => {
    let rateLimited = 0;
    let failed = 0;
    for (;;) {
      if (now() < downUntil) return null;
      await waitForSlot();
      let answered = false;
      try {
        const response = await fetchWith(url, {
          signal: createTimeoutSignal(undefined, REQUEST_TIMEOUT_MS),
          headers: { Accept: "application/json" },
        });
        answered = true;
        if (response.ok) return parsePage((await response.json()) as JsonValue);
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 429) {
          const wait = RATE_LIMIT_WAITS_MS[rateLimited];
          if (wait === undefined) return null;
          rateLimited += 1;
          await sleep(Math.max(wait, retryAfterMs(response)));
          continue;
        }
        if (response.status < 500) return null;
      } catch {
        // No answer, or one cut short. Tried once more below.
      }
      failed += 1;
      if (failed > 1) {
        if (!answered) downUntil = now() + DOWN_PAUSE_MS;
        return null;
      }
      await sleep(SERVER_RETRY_WAIT_MS);
    }
  };

  /** Reads the next page of a list. Null while there is more of it to read. */
  const readOn = async (malId: number, fetchWith: JikanFetch): Promise<JikanEpisodeList | null> => {
    const cached = complete.get(malId);
    if (cached) return cached;
    const before = partial.get(malId);
    const episodes = new Map((before?.episodes ?? []).map((row) => [row.number, row]));
    const page = before?.nextPage ?? 1;
    const listed = () => [...episodes.values()].toSorted((a, b) => a.number - b.number);
    const answer =
      page > MAX_PAGES
        ? null
        : await requestPage(`${JIKAN_BASE}/anime/${malId}/episodes?page=${page}`, fetchWith);
    // An empty page that promises more is a page that failed to load.
    if (answer === null || (answer.hasNext && answer.rows.length === 0)) {
      return { episodes: listed(), complete: false };
    }
    for (const row of answer.rows) episodes.set(row.number, row);
    if (answer.hasNext) {
      partial.set(malId, { episodes: listed(), nextPage: page + 1 });
      return null;
    }
    const list = { episodes: listed(), complete: true };
    complete.set(malId, list);
    partial.delete(malId);
    return list;
  };

  /**
   * One page at a time, whoever asked. Two that want the same show read it
   * together: each turn goes on from where the last one stopped.
   */
  const inTurn = (malId: number, fetchWith: JikanFetch): Promise<JikanEpisodeList | null> => {
    const page = turn.then(() => readOn(malId, fetchWith));
    turn = page.then(
      () => undefined,
      () => undefined,
    );
    return page;
  };

  return {
    async load(malId, fetchWith = systemFetch) {
      if (!Number.isSafeInteger(malId) || malId < 1) return NOTHING;
      const cached = complete.get(malId);
      if (cached) return cached;
      for (;;) {
        const list = await inTurn(malId, fetchWith);
        if (list) return list;
      }
    },
    clearForTest() {
      complete.clear();
      partial.clear();
      sentAt = [];
      downUntil = 0;
    },
  };
}

/** The one client. Its queue is what keeps every reader together under the limit. */
export const jikanEpisodes = createJikanEpisodeClient();
