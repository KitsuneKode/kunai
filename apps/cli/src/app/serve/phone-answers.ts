import {
  isJsonNumber,
  isJsonObject,
  isJsonString,
  type JsonObject,
  type LooseJsonValue,
} from "@kunai/types";

import type { PhoneLibrary } from "./phone-library";
import type { PhonePlayback } from "./phone-playback";
import type {
  PhoneAsked,
  PhoneEpisode,
  PhoneError,
  PhoneHome,
  PhoneLane,
  PhonePlay,
  PhoneProgress,
  PhoneSearch,
  PhoneTitle,
} from "./phone-types";

const MAX_QUERY = 200;

export const SAFE_HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
} as const;

/** Everything the server can answer with. */
type Answer =
  | PhoneHome
  | PhoneSearch
  | PhoneTitle
  | PhonePlay
  | PhoneError
  | { readonly episodes: readonly PhoneEpisode[] }
  | { readonly asked: readonly PhoneAsked[] }
  | { readonly finished: boolean }
  | { readonly paired: true };

export const text = (value: LooseJsonValue | undefined): string | undefined =>
  isJsonString(value) && value.length <= 300 ? value : undefined;
const count = (value: LooseJsonValue | undefined, least: number): number | undefined =>
  isJsonNumber(value) && value >= least ? value : undefined;
const whole = (value: LooseJsonValue | undefined, least: number): number | undefined =>
  Number.isInteger(value) ? count(value, least) : undefined;

const STATES = ["playing", "paused", "seeked", "ended", "stopped"] as const;

export function readProgress(body: JsonObject): PhoneProgress | null {
  const session = text(body.session);
  const position = count(body.position, 0);
  const duration = count(body.duration, 0);
  const state = STATES.find((name) => name === body.state);
  const order = whole(body.order, 1);
  if (!session || position === undefined || duration === undefined || !state || !order) return null;
  return {
    session,
    position: duration > 0 ? Math.min(position, duration) : position,
    duration,
    state,
    order,
  };
}

export function json(value: Answer, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(value, { status, headers: { ...SAFE_HEADERS, ...headers } });
}

export const refuse = (error: string, status: number, extra: Partial<PhoneError> = {}) =>
  json({ error, ...extra }, status);

const NOT_FOUND = "Kunai does not know this title any more. Search for it again.";
export const BAD_REQUEST = "The page sent something Kunai could not read. Reload it.";

/**
 * What the page asks once it is let in: titles, episodes, a stream, and what
 * was watched. The server asks it for each device that connected; on an iPhone
 * the page asks it inside itself (`apps/iphone`).
 */
export function createPhoneAnswers(deps: {
  readonly library: Pick<
    PhoneLibrary,
    "home" | "search" | "title" | "episodes" | "known" | "playable" | "providerFor" | "resumeAt"
  >;
  readonly playback: Pick<PhonePlayback, "play" | "subtitle" | "progress" | "asked">;
}): (request: Request, body: JsonObject, device: string, signal: AbortSignal) => Promise<Response> {
  const { library, playback } = deps;

  async function browse(url: URL, signal: AbortSignal): Promise<Response> {
    const key = url.searchParams.get("key") ?? "";
    switch (url.pathname) {
      case "/api/home":
        return json(await library.home(signal));
      case "/api/search": {
        const query = (url.searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY);
        const lane: PhoneLane = url.searchParams.get("lane") === "anime" ? "anime" : "screen";
        return json(
          query ? await library.search(query, lane, signal) : { cards: [], failed: false },
        );
      }
      case "/api/title": {
        const title = await library.title(key, signal);
        return title ? json(title) : refuse(NOT_FOUND, 404);
      }
      case "/api/episodes": {
        const season = whole(Number(url.searchParams.get("season")), 0) ?? 1;
        const episodes = await library.episodes(key, season, signal);
        return episodes ? json({ episodes }) : refuse(NOT_FOUND, 404);
      }
      default:
        return refuse("Not found.", 404);
    }
  }

  async function play(device: string, body: JsonObject, signal: AbortSignal): Promise<Response> {
    const known = library.known(text(body.key) ?? "");
    if (!known) return refuse(NOT_FOUND, 404);
    const season = whole(body.season, 0) ?? 1;
    const episode = whole(body.episode, 0) ?? 1;
    const target = await library.playable(known, { season, episode }, signal);
    const playing = await playback.play({
      device,
      known,
      ...target,
      providerId: library.providerFor(known.lane),
      start: count(body.start, 0) ?? library.resumeAt(known, { season, episode }),
      failed: text(body.failed),
      signal,
    });
    return playing
      ? json(playing)
      : refuse(
          "No source has a version a phone can play right now. Try again later, or play it in Kunai.",
          404,
        );
  }

  return async (request, body, device, signal) => {
    const url = new URL(request.url);
    const { pathname } = url;
    if (request.method === "POST") {
      if (pathname === "/api/play") return play(device, body, signal);
      const report = pathname === "/api/progress" ? readProgress(body) : null;
      if (pathname !== "/api/progress") return refuse("Not found.", 404);
      return report
        ? json({ finished: playback.progress(device, report) })
        : refuse(BAD_REQUEST, 400);
    }
    if (pathname === "/api/asked") return json({ asked: playback.asked(device) });
    const subtitle = /^\/s\/([0-9a-f-]{36})\/(\d{1,2})$/.exec(pathname);
    if (subtitle?.[1]) return playback.subtitle(device, subtitle[1], Number(subtitle[2]));
    return browse(url, signal);
  };
}

/** A request's JSON, or null when it is not an object. */
export async function bodyOf(request: Request): Promise<JsonObject | null> {
  if (request.method !== "POST") return {};
  // SAFETY: `json` can only give back what JSON holds, and the next line keeps objects alone.
  const body = (await request.json().catch(() => null)) as LooseJsonValue;
  return isJsonObject(body) ? body : null;
}
