import { canSaveFilterQuery, savedFilterDefaultName } from "@/domain/search/categories";
import { savedFilters, type createSavedFiltersStore } from "@/services/persistence/saved-filters";
import {
  isJsonNumber,
  isJsonObject,
  isJsonString,
  type JsonObject,
  type LooseJsonValue,
} from "@kunai/types";

import {
  buildPhoneCategories,
  buildPhoneFilters,
  MAX_FILTER_QUERY,
  parsePhoneLane,
  parsePhonePage,
  sanitizeSavedFilterName,
  validateSavedFilterQuery,
} from "./phone-filters";
import type { PhoneLibrary } from "./phone-library";
import type { PhonePlayback, PhoneRequest } from "./phone-playback";
import type { PhoneShelf } from "./phone-shelf";
import type {
  PhoneAround,
  PhoneAsked,
  PhoneCard,
  PhoneCategories,
  PhoneElsewhere,
  PhoneEpisode,
  PhoneError,
  PhoneFilters,
  PhoneHome,
  PhoneMarks,
  PhonePlay,
  PhoneProgress,
  PhoneSavedFilter,
  PhoneSearch,
  PhoneSettings,
  PhoneShelf as Shelf,
  PhoneSkip,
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
  | PhoneFilters
  | PhoneCategories
  | PhoneTitle
  | PhonePlay
  | PhoneElsewhere
  | PhoneError
  | { readonly items: readonly PhoneSavedFilter[] }
  | { readonly item: PhoneSavedFilter }
  | { readonly episodes: readonly PhoneEpisode[] }
  | { readonly asked: readonly PhoneAsked[] }
  | PhoneMarks
  | PhoneAround
  | Shelf
  | PhoneSettings
  | { readonly cards: readonly PhoneCard[] }
  | { readonly skips: readonly PhoneSkip[] }
  | { readonly done: true }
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

const CHANGES: ReadonlySet<string> = new Set([
  "/api/save",
  "/api/watched",
  "/api/forget",
  "/api/settings",
  "/api/saved-filters",
  "/api/saved-filters/rename",
  "/api/saved-filters/remove",
]);

const NOT_FOUND = "Kunai does not know this title any more. Search for it again.";
export const BAD_REQUEST = "The page sent something Kunai could not read. Reload it.";

export type PhoneSavedFiltersStore = ReturnType<typeof createSavedFiltersStore>;

export type PhoneAnswersDeps = {
  readonly library: Pick<
    PhoneLibrary,
    | "home"
    | "search"
    | "similar"
    | "title"
    | "episodes"
    | "marks"
    | "around"
    | "known"
    | "playable"
    | "providerFor"
    | "resumeAt"
  > & { readonly currentYear?: () => number };
  readonly playback: Pick<
    PhonePlayback,
    "play" | "ready" | "elsewhere" | "subtitle" | "progress" | "asked" | "skips" | "release"
  >;
  readonly shelf: Pick<PhoneShelf, "all" | "save" | "tick" | "forget">;
  readonly settings: {
    readonly read: () => PhoneSettings;
    readonly change: (body: JsonObject) => Promise<PhoneSettings | null>;
  };
  readonly savedFilters?: PhoneSavedFiltersStore;
};

/**
 * What the page asks once it is let in: titles, episodes, a stream, and what
 * was watched. The server asks it for each device that connected; on an iPhone
 * the page asks it inside itself (`apps/iphone`).
 */
export function createPhoneAnswers(
  deps: PhoneAnswersDeps,
): (request: Request, body: JsonObject, device: string, signal: AbortSignal) => Promise<Response> {
  const { library, playback, shelf, settings } = deps;
  const savedStore = deps.savedFilters ?? savedFilters;
  const yearNow = () => library.currentYear?.() ?? new Date().getUTCFullYear();

  async function browse(url: URL, signal: AbortSignal): Promise<Response> {
    const key = url.searchParams.get("key") ?? "";
    switch (url.pathname) {
      case "/api/home":
        return json(await library.home(signal));
      case "/api/search": {
        const lane = parsePhoneLane(url.searchParams.get("lane"));
        const page = parsePhonePage(url.searchParams.get("page"));
        if (!lane || !page) return refuse(BAD_REQUEST, 400);
        const query = (url.searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY);
        const f = (url.searchParams.get("f") ?? "").trim().slice(0, MAX_FILTER_QUERY);
        if (!query && !f) return json({ cards: [], failed: false });
        const result = await library.search(query, lane, signal, { f, page });
        return json({
          ...result,
          ...(result.f
            ? {
                canSave: canSaveFilterQuery(result.f),
                defaultName: savedFilterDefaultName(result.f),
              }
            : {}),
        });
      }
      case "/api/filters": {
        const lane = parsePhoneLane(url.searchParams.get("lane"));
        if (!lane) return refuse(BAD_REQUEST, 400);
        const f = (url.searchParams.get("f") ?? "").trim().slice(0, MAX_FILTER_QUERY);
        const typedYear = url.searchParams.get("year") ?? undefined;
        const built = buildPhoneFilters({ lane, f, year: yearNow(), typedYear });
        if ("error" in built) return refuse(built.error, 400);
        return json(built);
      }
      case "/api/categories": {
        const lane = parsePhoneLane(url.searchParams.get("lane"));
        if (!lane) return refuse(BAD_REQUEST, 400);
        return json(buildPhoneCategories({ lane, year: yearNow(), saved: savedStore.list() }));
      }
      case "/api/saved-filters": {
        const rawLane = url.searchParams.get("lane");
        const lane = rawLane ? parsePhoneLane(rawLane) : null;
        if (rawLane && !lane) return refuse(BAD_REQUEST, 400);
        const items: PhoneSavedFilter[] = savedStore
          .list()
          .filter((entry) => entry.lane === "screen" || entry.lane === "anime")
          .filter((entry) => !lane || entry.lane === lane)
          .map(({ id, name, query, lane: entryLane }) => ({
            id,
            name,
            query,
            lane: entryLane === "anime" ? "anime" : "screen",
          }));
        return json({ items });
      }
      case "/api/similar": {
        const found = await library.similar(key, signal);
        return found ? json({ cards: found }) : refuse(NOT_FOUND, 404);
      }
      case "/api/shelf":
        return json(await shelf.all(signal));
      case "/api/settings":
        return json(settings.read());
      case "/api/title": {
        const title = await library.title(key, signal);
        return title ? json(title) : refuse(NOT_FOUND, 404);
      }
      case "/api/episodes": {
        const season = whole(Number(url.searchParams.get("season")), 0) ?? 1;
        const episodes = await library.episodes(key, season, signal);
        return episodes ? json({ episodes }) : refuse(NOT_FOUND, 404);
      }
      case "/api/marks": {
        const marks = await library.marks(key, signal);
        return marks ? json(marks) : refuse(NOT_FOUND, 404);
      }
      case "/api/around": {
        const number = (name: string) => whole(Number(url.searchParams.get(name)), 0) ?? 1;
        const ref = { season: number("season"), episode: number("episode") };
        const found = await library.around(key, ref, signal);
        return found ? json(found) : refuse(NOT_FOUND, 404);
      }
      default:
        return refuse("Not found.", 404);
    }
  }

  async function changeSavedFilter(pathname: string, body: JsonObject): Promise<Response> {
    if (pathname === "/api/saved-filters") {
      const lane = parsePhoneLane(text(body.lane));
      const query = lane ? validateSavedFilterQuery(body.f, lane, yearNow()) : null;
      if (!lane || !query) return refuse("Pick at least one valid filter before saving.", 400);
      const rawName = body.name === undefined ? savedFilterDefaultName(query) : body.name;
      const name = sanitizeSavedFilterName(rawName);
      if (!name) return refuse("Enter a short name for this filter.", 400);
      const added = savedStore.add({ name, query, lane });
      await savedStore.flush();
      return json({
        item: {
          id: added.id,
          name: added.name,
          query: added.query,
          lane: added.lane === "anime" ? "anime" : "screen",
        },
      });
    }
    const id = text(body.id)?.trim();
    if (!id) return refuse(BAD_REQUEST, 400);
    if (pathname === "/api/saved-filters/rename") {
      const name = sanitizeSavedFilterName(body.name);
      if (!name) return refuse("Enter a short name for this filter.", 400);
      const updated = savedStore.rename(id, name);
      if (!updated) return refuse("That saved filter is already gone.", 404);
      await savedStore.flush();
      return json({
        item: {
          id: updated.id,
          name: updated.name,
          query: updated.query,
          lane: updated.lane === "anime" ? "anime" : "screen",
        },
      });
    }
    const removed = savedStore.remove(id);
    if (!removed) return refuse("That saved filter is already gone.", 404);
    await savedStore.flush();
    return json({ done: true });
  }

  /** Changes to the history and My list. */
  async function change(pathname: string, body: JsonObject, signal: AbortSignal) {
    if (pathname === "/api/settings") {
      const changed = await settings.change(body);
      return changed ? json(changed) : refuse(BAD_REQUEST, 400);
    }
    if (pathname.startsWith("/api/saved-filters")) return changeSavedFilter(pathname, body);
    const known = library.known(text(body.key) ?? "");
    if (!known) return refuse(NOT_FOUND, 404);
    if (pathname === "/api/forget") shelf.forget(known);
    else {
      const { on } = body;
      if (on !== true && on !== false) return refuse(BAD_REQUEST, 400);
      if (pathname === "/api/save") shelf.save(known, on);
      else {
        const ref = { season: whole(body.season, 0) ?? 1, episode: whole(body.episode, 0) ?? 1 };
        await shelf.tick(known, ref, on, signal);
      }
    }
    return json({ done: true });
  }

  async function wanted(
    device: string,
    body: JsonObject,
    signal: AbortSignal,
  ): Promise<PhoneRequest | null> {
    const known = library.known(text(body.key) ?? "");
    if (!known) return null;
    const season = whole(body.season, 0) ?? 1;
    const episode = whole(body.episode, 0) ?? 1;
    const target = await library.playable(known, { season, episode }, signal);
    return {
      device,
      known,
      ...target,
      providerId: library.providerFor(known.lane),
      start: count(body.start, 0) ?? library.resumeAt(known, { season, episode }),
      failed: text(body.failed),
      avoid: text(body.avoid),
      source: text(body.source),
      audio: body.audio === "dub" || body.audio === "original" ? body.audio : undefined,
      signal,
    };
  }

  /** The page says what will probably be played next. */
  async function ready(device: string, body: JsonObject, signal: AbortSignal): Promise<Response> {
    const request = await wanted(device, body, signal);
    if (!request) return refuse(NOT_FOUND, 404);
    await playback.ready(request);
    return json({ done: true });
  }

  async function elsewhere(device: string, body: JsonObject, signal: AbortSignal) {
    const request = await wanted(device, body, signal);
    if (!request) return refuse(NOT_FOUND, 404);
    const found = playback.elsewhere(request);
    return found ? json(found) : refuse("The web player does not have this title.", 404);
  }

  async function play(device: string, body: JsonObject, signal: AbortSignal): Promise<Response> {
    const request = await wanted(device, body, signal);
    if (!request) return refuse(NOT_FOUND, 404);
    const playing = await playback.play(request);
    if (playing) return json(playing);
    const asked = playback.asked(device);
    if (
      asked.length &&
      asked.every(({ state }) => state === "timeout" || state === "unreachable")
    ) {
      return refuse(
        body.source
          ? "This source didn’t respond. Try another source."
          : "The sources didn’t respond. Retry or use the web player if available.",
        503,
      );
    }
    return refuse(
      body.source
        ? "This source had no stream this phone can play. Choose another one."
        : "No source had a stream this phone can play. Try again in a few minutes.",
      404,
    );
  }

  return async (request, body, device, signal) => {
    const url = new URL(request.url);
    const { pathname } = url;
    if (request.method === "POST") {
      if (pathname === "/api/play") return play(device, body, signal);
      if (pathname === "/api/elsewhere") return elsewhere(device, body, signal);
      if (pathname === "/api/release") {
        const session = text(body.session);
        if (!session) return refuse(BAD_REQUEST, 400);
        playback.release(device, session);
        return json({ done: true });
      }
      if (pathname === "/api/ready") return ready(device, body, signal);
      if (CHANGES.has(pathname)) return change(pathname, body, signal);
      const report = pathname === "/api/progress" ? readProgress(body) : null;
      if (pathname !== "/api/progress") return refuse("Not found.", 404);
      return report
        ? json({ finished: playback.progress(device, report) })
        : refuse(BAD_REQUEST, 400);
    }
    if (pathname === "/api/asked") return json({ asked: playback.asked(device) });
    if (pathname === "/api/skips")
      return json({
        skips: await playback.skips(device, url.searchParams.get("session") ?? "", signal),
      });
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
