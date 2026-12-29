import { canSaveFilterQuery, savedFilterDefaultName } from "@/domain/search/categories";
import { savedFilters, type createSavedFiltersStore } from "@/services/persistence/saved-filters";
import {
  isJsonNumber,
  isJsonObject,
  isJsonString,
  type JsonObject,
  type LooseJsonValue,
} from "@kunai/types";

import type { createPhoneBackup } from "./phone-backup";
import { parseCalendarTab, type createPhoneCalendar } from "./phone-calendar";
import { attachNewEpisodeRow } from "./phone-cards";
import type { PhoneDownloadManager } from "./phone-downloads";
import {
  buildPhoneCategories,
  buildPhoneFilters,
  MAX_FILTER_QUERY,
  parsePhoneLane,
  parsePhonePage,
  sanitizeSavedFilterName,
  validateSavedFilterQuery,
} from "./phone-filters";
import type { createPhoneFollowing } from "./phone-following";
import type { PhoneLibrary } from "./phone-library";
import type { PhonePlayback, PhoneRequest } from "./phone-playback";
import type { PhoneShelf } from "./phone-shelf";
import { parseStatsRange, type createPhoneStats } from "./phone-stats";
import type { createPhoneSync } from "./phone-sync";
import type {
  PhoneAround,
  PhoneAsked,
  PhoneBackupResult,
  PhoneBackupSummary,
  PhoneCalendar,
  PhoneCard,
  PhoneCategories,
  PhoneDownloads,
  PhoneElsewhere,
  PhoneEpisode,
  PhoneError,
  PhoneFilters,
  PhoneFollowState,
  PhoneHome,
  PhoneMarks,
  PhoneNotifications,
  PhonePlay,
  PhoneProgress,
  PhoneQueueItem,
  PhoneRow,
  PhoneSavedFilter,
  PhoneSearch,
  PhoneSettings,
  PhoneShelf as Shelf,
  PhoneSkip,
  PhoneSubtitleSearch,
  PhoneSources,
  PhoneStats,
  PhoneSync,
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
  | PhoneRow
  | PhoneSearch
  | PhoneFilters
  | PhoneCategories
  | PhoneCalendar
  | PhoneDownloads
  | PhoneNotifications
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
  | PhoneSources
  | PhoneStats
  | PhoneSync
  | PhoneBackupSummary
  | PhoneBackupResult
  | { readonly cards: readonly PhoneCard[] }
  | { readonly card: PhoneCard }
  | { readonly hidden: boolean }
  | { readonly queue: readonly PhoneQueueItem[] }
  | { readonly skips: readonly PhoneSkip[] }
  | PhoneSubtitleSearch
  | { readonly done: true; readonly undoId?: string; readonly count?: number; readonly id?: string }
  | { readonly state: PhoneFollowState }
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
  "/api/favorite",
  "/api/follow",
  "/api/not-interested",
  "/api/queue",
  "/api/watched",
  "/api/watched-bulk",
  "/api/watched-undo",
  "/api/forget",
  "/api/clear-history",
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
  > & {
    readonly currentYear?: () => number;
    readonly homeRow?: PhoneLibrary["homeRow"];
    readonly searchAll?: PhoneLibrary["searchAll"];
    readonly surprise?: PhoneLibrary["surprise"];
    readonly setHidden?: PhoneLibrary["setHidden"];
  };
  readonly playback: Pick<
    PhonePlayback,
    "play" | "ready" | "elsewhere" | "subtitle" | "progress" | "asked" | "skips" | "release"
  > &
    Partial<Pick<PhonePlayback, "sources" | "changeSources" | "resetSources" | "subtitles">>;
  readonly shelf: Pick<PhoneShelf, "all" | "save" | "tick" | "forget" | "clearHistory"> &
    Partial<
      Pick<
        PhoneShelf,
        | "favorite"
        | "enqueue"
        | "removeQueue"
        | "reorderQueue"
        | "clearQueue"
        | "markBulk"
        | "undoBulk"
      >
    >;
  readonly settings: {
    readonly read: () => PhoneSettings;
    readonly change: (body: JsonObject) => Promise<PhoneSettings | null>;
  };
  readonly savedFilters?: PhoneSavedFiltersStore;
  readonly calendar?: ReturnType<typeof createPhoneCalendar>;
  readonly following?: ReturnType<typeof createPhoneFollowing>;
  readonly backup?: ReturnType<typeof createPhoneBackup>;
  readonly downloads?: Pick<
    PhoneDownloadManager,
    | "list"
    | "enqueue"
    | "pause"
    | "resume"
    | "remove"
    | "setWifiOnly"
    | "play"
    | "recordProgress"
    | "serveMedia"
  >;
  readonly stats?: ReturnType<typeof createPhoneStats>;
  readonly sync?: ReturnType<typeof createPhoneSync>;
};

/**
 * What the page asks once it is let in: titles, episodes, a stream, and what
 * was watched. The server asks it for each device that connected; on an iPhone
 * the page asks it inside itself (`apps/iphone`).
 */
export function createPhoneAnswers(
  deps: PhoneAnswersDeps,
): (
  request: Request,
  body: JsonObject,
  device: string,
  signal: AbortSignal,
  options?: { readonly isLocal?: boolean },
) => Promise<Response> {
  const { library, playback, shelf, settings } = deps;
  const savedStore = deps.savedFilters ?? savedFilters;
  const yearNow = () => library.currentYear?.() ?? new Date().getUTCFullYear();

  async function browse(url: URL, signal: AbortSignal, isLocal: boolean): Promise<Response> {
    const key = url.searchParams.get("key") ?? "";
    switch (url.pathname) {
      case "/api/home": {
        const home = await library.home(signal);
        return json(
          deps.following
            ? attachNewEpisodeRow(
                home,
                deps.following.list().items,
                (k) => library.known(k),
                Date.now(),
              )
            : home,
        );
      }
      case "/api/home/row": {
        if (!library.homeRow) return refuse("Not found.", 404);
        const id = (url.searchParams.get("id") ?? "").trim();
        const row = id ? await library.homeRow(id, signal) : null;
        return row ? json(row) : refuse("Not found.", 404);
      }
      case "/api/surprise": {
        if (!library.surprise) return refuse("Not found.", 404);
        const rawLane = url.searchParams.get("lane");
        const lane = rawLane ? parsePhoneLane(rawLane) : undefined;
        if (rawLane && !lane) return refuse(BAD_REQUEST, 400);
        const card = await library.surprise(lane ?? undefined, signal);
        return card ? json({ card }) : refuse("Nothing to surprise you with right now.", 404);
      }
      case "/api/search": {
        const rawLane = url.searchParams.get("lane");
        const page = parsePhonePage(url.searchParams.get("page"));
        if (!page) return refuse(BAD_REQUEST, 400);
        const query = (url.searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY);
        const f = (url.searchParams.get("f") ?? "").trim().slice(0, MAX_FILTER_QUERY);
        if (rawLane === "all") {
          if (f) return refuse(BAD_REQUEST, 400);
          if (!query) return json({ cards: [], failed: false });
          return library.searchAll
            ? json(await library.searchAll(query, signal, { page }))
            : json(await library.search(query, "screen", signal, { page }));
        }
        const lane = parsePhoneLane(rawLane);
        if (!lane) return refuse(BAD_REQUEST, 400);
        if (!query && !f) return json({ cards: [], failed: false });
        const result = await library.search(query, lane, signal, { f, page });
        return json(
          result.f
            ? {
                ...result,
                canSave: canSaveFilterQuery(result.f),
                defaultName: savedFilterDefaultName(result.f),
              }
            : result,
        );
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
      case "/api/calendar": {
        if (!deps.calendar) return refuse("Not found.", 404);
        const tab = parseCalendarTab(url.searchParams.get("tab"));
        return json(await deps.calendar(tab, signal));
      }
      case "/api/notifications": {
        if (!deps.following) return refuse("Not found.", 404);
        return json(deps.following.list());
      }
      case "/api/library/export": {
        if (!deps.backup) return refuse("Not found.", 404);
        const data = deps.backup.exportLibrary();
        const day = data.exportedAt.slice(0, 10);
        return new Response(JSON.stringify(data, null, 2), {
          status: 200,
          headers: {
            ...SAFE_HEADERS,
            "content-type": "application/json; charset=utf-8",
            "content-disposition": `attachment; filename="kunai-library-${day}.json"`,
          },
        });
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
      case "/api/sources":
        return playback.sources ? json(playback.sources()) : refuse("Not found.", 404);
      case "/api/sync":
        return deps.sync
          ? json(deps.sync.status(undefined, { local: isLocal }))
          : refuse("Not found.", 404);
      case "/api/downloads":
        return deps.downloads
          ? json(await deps.downloads.list())
          : json({ supported: false, wifiOnly: true, usedBytes: 0, freeBytes: 0, items: [] });
      case "/api/stats":
        return deps.stats
          ? json(deps.stats(parseStatsRange(url.searchParams.get("range"))))
          : refuse("Not found.", 404);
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
    if (pathname === "/api/clear-history") {
      if (body.confirm !== true) return refuse(BAD_REQUEST, 400);
      shelf.clearHistory();
      return json({ done: true });
    }
    if (pathname === "/api/watched-undo") {
      const undoId = text(body.undoId);
      if (!undoId || !shelf.undoBulk) return refuse(BAD_REQUEST, 400);
      const ok = await shelf.undoBulk(undoId, signal);
      return ok ? json({ done: true }) : refuse("Nothing to undo.", 404);
    }
    if (pathname === "/api/queue") {
      const action = body.action;
      if (action === "clear") {
        if (body.confirm !== true || !shelf.clearQueue) return refuse(BAD_REQUEST, 400);
        return json({ queue: shelf.clearQueue() });
      }
      if (action === "remove") {
        const id = text(body.id);
        if (!id || !shelf.removeQueue) return refuse(BAD_REQUEST, 400);
        return json({ queue: shelf.removeQueue(id) });
      }
      if (action === "reorder") {
        if (!Array.isArray(body.order) || !body.order.every(isJsonString) || !shelf.reorderQueue)
          return refuse(BAD_REQUEST, 400);
        const queue = shelf.reorderQueue(body.order);
        return queue ? json({ queue }) : refuse(BAD_REQUEST, 400);
      }
      if (action === "add") {
        const known = library.known(text(body.key) ?? "");
        if (!known || !shelf.enqueue) return refuse(NOT_FOUND, 404);
        const season = whole(body.season, 0);
        const episode = whole(body.episode, 1);
        const ref = season !== undefined && episode !== undefined ? { season, episode } : undefined;
        return json({ queue: shelf.enqueue(known, ref) });
      }
      return refuse(BAD_REQUEST, 400);
    }
    const known = library.known(text(body.key) ?? "");
    if (!known) return refuse(NOT_FOUND, 404);
    if (pathname === "/api/forget") shelf.forget(known);
    else if (pathname === "/api/not-interested") {
      if (!library.setHidden) return refuse("Not found.", 404);
      if (body.hidden !== true && body.hidden !== false) return refuse(BAD_REQUEST, 400);
      return json({ hidden: library.setHidden(known, body.hidden) });
    } else if (pathname === "/api/follow") {
      if (!deps.following) return refuse("Not found.", 404);
      const state = body.state;
      if (state !== "following" && state !== "muted" && state !== "implicit")
        return refuse(BAD_REQUEST, 400);
      return json({ state: deps.following.setFollow(known, state) });
    } else if (pathname === "/api/watched-bulk") {
      const scope = body.scope;
      const season = whole(body.season, 0);
      if (season === undefined || !shelf.markBulk) return refuse(BAD_REQUEST, 400);
      if (scope === "season") {
        const result = await shelf.markBulk(known, text(body.key) ?? "", { scope, season }, signal);
        return result ? json({ done: true, ...result }) : refuse(BAD_REQUEST, 400);
      }
      if (scope === "up-to") {
        const episode = whole(body.episode, 1);
        if (episode === undefined) return refuse(BAD_REQUEST, 400);
        const result = await shelf.markBulk(
          known,
          text(body.key) ?? "",
          { scope, season, episode },
          signal,
        );
        return result ? json({ done: true, ...result }) : refuse(BAD_REQUEST, 400);
      }
      return refuse(BAD_REQUEST, 400);
    } else {
      const { on } = body;
      if (on !== true && on !== false) return refuse(BAD_REQUEST, 400);
      if (pathname === "/api/save") shelf.save(known, on);
      else if (pathname === "/api/favorite") {
        if (!shelf.favorite) return refuse("Not found.", 404);
        shelf.favorite(known, on);
      } else {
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

  return async (request, body, device, signal, options) => {
    const isLocal = options?.isLocal ?? true;
    const url = new URL(request.url);
    const { pathname } = url;
    if (request.method === "POST") {
      if (pathname === "/api/play") return play(device, body, signal);
      if (pathname === "/api/elsewhere") return elsewhere(device, body, signal);
      if (pathname === "/api/sources") {
        if (!playback.changeSources) return refuse("Not found.", 404);
        const result = await playback.changeSources(body);
        return result.ok ? json(result.sources) : refuse(result.error, result.status);
      }
      if (pathname === "/api/sources/reset") {
        if (!playback.resetSources) return refuse("Not found.", 404);
        const result = playback.resetSources(body);
        return result ? json(result) : refuse(BAD_REQUEST, 400);
      }
      if (pathname === "/api/sync/connect") {
        if (!deps.sync) return refuse("Not found.", 404);
        const result = await deps.sync.connect(body.id, signal, { local: isLocal });
        return "error" in result ? refuse(result.error, result.status) : json(result);
      }
      if (pathname === "/api/sync/pause") {
        if (!deps.sync) return refuse("Not found.", 404);
        if (body.paused !== true && body.paused !== false) return refuse(BAD_REQUEST, 400);
        const result = await deps.sync.pause(body.id, body.paused, { local: isLocal });
        return "error" in result ? refuse(result.error, result.status) : json(result);
      }
      if (pathname === "/api/sync/disconnect") {
        if (!deps.sync) return refuse("Not found.", 404);
        if (body.confirm !== true) return refuse(BAD_REQUEST, 400);
        const result = await deps.sync.disconnect(body.id, signal, { local: isLocal });
        return "error" in result ? refuse(result.error, result.status) : json(result);
      }
      if (pathname === "/api/sync/push") {
        if (!deps.sync) return refuse("Not found.", 404);
        return json(await deps.sync.push({ local: isLocal }));
      }
      if (pathname === "/api/downloads/add") {
        if (!deps.downloads) return refuse("Downloads are available in the Android app only.", 400);
        const known = library.known(text(body.key) ?? "");
        if (!known) return refuse(NOT_FOUND, 404);
        const season = whole(body.season, 0) ?? 1;
        const episode = whole(body.episode, 0) ?? 1;
        const target = await library.playable(known, { season, episode }, signal);
        const result = await deps.downloads.enqueue({
          known,
          title: target.title,
          episode: target.episode,
          metered: body.metered === true,
          signal,
        });
        return result.ok ? json({ done: true, id: result.id }) : refuse(result.error, 400);
      }
      if (pathname === "/api/downloads/pause") {
        const id = text(body.id);
        if (!deps.downloads || !id) return refuse(BAD_REQUEST, 400);
        return deps.downloads.pause(id) ? json({ done: true }) : refuse("Not found.", 404);
      }
      if (pathname === "/api/downloads/resume") {
        const id = text(body.id);
        if (!deps.downloads || !id) return refuse(BAD_REQUEST, 400);
        const result = deps.downloads.resume(id, body.metered === true);
        return result.ok ? json({ done: true }) : refuse(result.error ?? BAD_REQUEST, 400);
      }
      if (pathname === "/api/downloads/delete") {
        const id = text(body.id);
        if (!deps.downloads || !id) return refuse(BAD_REQUEST, 400);
        return (await deps.downloads.remove(id)) ? json({ done: true }) : refuse("Not found.", 404);
      }
      if (pathname === "/api/downloads/wifi-only") {
        if (!deps.downloads || (body.on !== true && body.on !== false))
          return refuse(BAD_REQUEST, 400);
        return json(await deps.downloads.setWifiOnly(body.on));
      }
      if (pathname === "/api/downloads/play") {
        const id = text(body.id);
        if (!deps.downloads || !id) return refuse(BAD_REQUEST, 400);
        const playing = deps.downloads.play(id);
        return playing ? json(playing) : refuse("That download is not ready to play.", 404);
      }
      if (pathname === "/api/release") {
        const session = text(body.session);
        if (!session) return refuse(BAD_REQUEST, 400);
        playback.release(device, session);
        return json({ done: true });
      }
      if (pathname === "/api/ready") return ready(device, body, signal);
      if (pathname === "/api/notifications/read") {
        if (!deps.following) return refuse("Not found.", 404);
        const all = body.all === true;
        const dedupKey = text(body.dedupKey);
        if (!all && !dedupKey) return refuse(BAD_REQUEST, 400);
        return json(deps.following.markRead(all ? { all: true } : { dedupKey }));
      }
      if (pathname === "/api/library/import/preview") {
        if (!deps.backup) return refuse("Not found.", 404);
        const result = deps.backup.preview(body);
        return "error" in result ? refuse(result.error, 400) : json(result);
      }
      if (pathname === "/api/library/import") {
        if (!deps.backup) return refuse("Not found.", 404);
        const result = await deps.backup.importLibrary(body);
        return "error" in result ? refuse(result.error, 400) : json(result);
      }
      if (CHANGES.has(pathname)) return change(pathname, body, signal);
      if (pathname === "/api/progress") {
        const report = readProgress(body);
        if (!report) return refuse(BAD_REQUEST, 400);
        if (report.session.startsWith("offline:") && deps.downloads) {
          return json({
            finished: deps.downloads.recordProgress(
              report.session.slice("offline:".length),
              report,
            ),
          });
        }
        return json({ finished: playback.progress(device, report) });
      }
      return refuse("Not found.", 404);
    }
    if (pathname === "/api/asked") return json({ asked: playback.asked(device) });
    if (pathname === "/api/subtitles") {
      const more = url.searchParams.get("more") === "1";
      const language = url.searchParams.get("language") ?? undefined;
      if (language !== undefined && !/^[a-z]{2}$/.test(language)) return refuse(BAD_REQUEST, 400);
      return json(
        (await playback.subtitles?.(
          device,
          url.searchParams.get("session") ?? "",
          signal,
          more,
          language,
        )) ?? { subtitles: [] },
      );
    }
    if (pathname === "/api/skips")
      return json({
        skips: await playback.skips(device, url.searchParams.get("session") ?? "", signal),
      });
    const subtitle = /^\/s\/([0-9a-f-]{36})\/(\d{1,2})$/.exec(pathname);
    if (subtitle?.[1]) return playback.subtitle(device, subtitle[1], Number(subtitle[2]));
    const downloadMedia = /^\/d\/([0-9a-f-]{36})\/([a-zA-Z0-9._-]{1,120})$/.exec(pathname);
    if (downloadMedia?.[1] && downloadMedia[2] && deps.downloads) {
      return deps.downloads.serveMedia(downloadMedia[1], downloadMedia[2], request);
    }
    return browse(url, signal, isLocal);
  };
}

export type BodyReadResult =
  | { readonly ok: true; readonly body: JsonObject }
  | { readonly ok: false; readonly reason: "too-large" | "invalid" | "aborted" };

/**
 * Reads a POST request's JSON object while enforcing a hard byte ceiling on the stream,
 * so chunked transfer encoding without `Content-Length` cannot bypass the limit.
 */
export async function readJsonBody(
  request: Request,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<BodyReadResult> {
  if (request.method !== "POST") return { ok: true, body: {} };
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, reason: "too-large" };
  }
  if (!request.body) return { ok: false, reason: "invalid" };
  const reader = request.body.getReader();
  const onAbort = () => void reader.cancel("aborted").catch(() => {});
  signal?.addEventListener("abort", onAbort, { once: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (signal?.aborted) return { ok: false, reason: "aborted" };
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("too-large").catch(() => {});
        return { ok: false, reason: "too-large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, reason: signal?.aborted ? "aborted" : "invalid" };
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
  if (signal?.aborted) return { ok: false, reason: "aborted" };
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return isJsonObject(parsed) ? { ok: true, body: parsed } : { ok: false, reason: "invalid" };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

/** A request's JSON, or null when it is not an object. */
export async function bodyOf(request: Request): Promise<JsonObject | null> {
  if (request.method !== "POST") return {};
  const body: unknown = await request.json().catch(() => null);
  return isJsonObject(body) ? body : null;
}
