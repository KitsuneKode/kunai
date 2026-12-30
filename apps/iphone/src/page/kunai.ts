import { BAD_REQUEST, createPhoneAnswers, refuse } from "@/app/serve/phone-answers";
import { createPhoneBackup } from "@/app/serve/phone-backup";
import { readJsonBody } from "@/app/serve/phone-body";
import { createPhoneCalendar } from "@/app/serve/phone-calendar";
import { createPhoneFollowing } from "@/app/serve/phone-following";
import { PhoneLibrary } from "@/app/serve/phone-library";
import { PhonePlayback } from "@/app/serve/phone-playback";
import { changeSettings, readSettings } from "@/app/serve/phone-settings";
import { PhoneShelf } from "@/app/serve/phone-shelf";
import { createPhoneStats } from "@/app/serve/phone-stats";
import { createPhoneSync } from "@/app/serve/phone-sync";
import { bootstrapCoreInfra, bootstrapPersistence } from "@/container/bootstrap-persistence";
import { bootstrapProviders } from "@/container/bootstrap-providers";
import { fetchArmIdGraph } from "@/services/catalog/arm-client";
import { CatalogIdentityService } from "@/services/catalog/CatalogIdentityService";
import { createCatalogScheduleService } from "@/services/catalog/CatalogScheduleService";
import { createEpisodeMarksService } from "@/services/catalog/create-episode-marks-service";
import { TimelineService } from "@/services/catalog/TimelineService";
import { ContinueWatchingService } from "@/services/continuation/ContinueWatchingService";
import { NotificationService } from "@/services/notifications/NotificationService";
import { hiddenTitles } from "@/services/persistence/hidden-titles";
import { savedFilters } from "@/services/persistence/saved-filters";
import { RecommendationServiceImpl } from "@/services/recommendations/RecommendationServiceImpl";
import { SEARCH_SERVICE_DEFINITIONS } from "@/services/search/definitions";
import { SearchRegistryImpl } from "@/services/search/SearchRegistry";
import { reconcileSyncMutations } from "@/services/sync/reconcile-sync-mutations";

import { ask, scriptSide, scriptStopped, toBase64 } from "./bridge";
import { hiddenSaved, written, librarySaved, retryWrites } from "./disk";
import { settleAll, settleLibrary } from "./stand-ins/sqlite";

const PHONE = "phone";
const MAX_BODY_BYTES = 8 * 1_024;
const MAX_BACKUP_BODY_BYTES = 4 * 1_024 * 1_024;
const LARGE_BODY_PATHS = new Set(["/api/library/import", "/api/library/import/preview"]);

/**
 * Sources whose streams opened in a phone's own player on 2026-12-26, the ones with
 * quick video servers first. Only an order to begin with: what this phone finds out about
 * each source changes it, each stream is still tried before it is used, and the rest come after.
 */
const OPENS_ALONE = [
  "vidrock",
  "imovies",
  "kaizoku-films",
  "cineruv",
  "rivestream",
  "kaizoku",
  "hianime",
  "koianime",
  "anizone",
  "anilight",
  "kickassanime",
];

const STOPPED =
  "Scriptable isn’t responding. Return to Scriptable and try again. If it stays offline, reopen Kunai.";

/** Leaves the first thing to go on with where the widget finds it. */
async function tellWidget(library: PhoneLibrary): Promise<void> {
  const next = library.continueCards()[0];
  if (!next) return;
  const { title, detail, poster } = next;
  const data = toBase64(new TextEncoder().encode(JSON.stringify({ title, detail, poster })));
  await ask({ write: "next.json", data });
}

/**
 * Kunai with its sources, history and settings, answering the page it runs in.
 * The same parts `kunai serve` uses, without the ones for a terminal, mpv,
 * downloads or other programs.
 */
export async function startKunai(): Promise<(request: Request) => Promise<Response>> {
  const core = bootstrapCoreInfra();
  const persistence = await bootstrapPersistence(undefined, core);
  // Kunai's own name lookups need connections a page cannot open. The phone does them.
  if (persistence.config.providerDns !== "system")
    await persistence.config.update({ providerDns: "system" });
  const providers = await bootstrapProviders(persistence);
  const container = {
    ...persistence,
    ...providers,
    continueWatchingService: new ContinueWatchingService(persistence.historyRepository),
    recommendationService: new RecommendationServiceImpl(persistence.recommendationCache),
    episodeMarks: createEpisodeMarksService(persistence.recommendationCache),
    searchRegistry: new SearchRegistryImpl(core, [...SEARCH_SERVICE_DEFINITIONS]),
    catalogIdentityService: new CatalogIdentityService({
      arm: { fetchIds: fetchArmIdGraph },
      cache: persistence.catalogCrosswalk,
    }),
    timelineService: new TimelineService(createCatalogScheduleService(persistence.scheduleCache)),
  };
  const mirror = () => {
    void reconcileSyncMutations(container, {
      scheduleContinuation: (task, delayMs = 0) => {
        setTimeout(() => void task(), delayMs);
      },
    })
      .then((result) => {
        if (result.queued > 0) persistence.syncService.deliverSoon();
        return undefined;
      })
      .catch((error) => {
        persistence.diagnosticsService.record({
          category: "sync",
          message: "Change was saved locally but could not be reconciled for tracker sync",
          context: { error: error instanceof Error ? error.name : "unknown" },
        });
      });
  };
  const playback = new PhonePlayback(container, {
    direct: { first: OPENS_ALONE },
    onTiming: (findMs, checkMs, prepared) => {
      performance.clearMarks("source-ready");
      performance.mark("source-ready", { detail: { findMs, checkMs, prepared } });
    },
    onSaved: mirror,
  });
  const library = new PhoneLibrary(container);
  const notificationService = new NotificationService({
    repo: persistence.notificationRepository,
    getMutedTitleIds: () =>
      new Set(
        persistence.followedTitleRepository.listByPreference("muted").map((item) => item.titleId),
      ),
  });
  const following = createPhoneFollowing({
    followedTitleRepository: persistence.followedTitleRepository,
    notificationService,
    historyRepository: persistence.historyRepository,
    register: (item) => {
      const base = {
        id: item.titleId,
        type: item.contentType ?? (item.mediaKind === "movie" ? "movie" : "series"),
        title: item.title,
        year: "",
        overview: "",
        posterPath: null,
        metadataSource: "notifications",
        externalIds: item.externalIds,
      } as const;
      return library.register(
        item.mediaKind === "anime" ? { ...base, isAnime: true } : { ...base },
        item.mediaKind === "anime" ? "anime" : "screen",
      );
    },
  });
  const settings = {
    read: () => readSettings(persistence.config),
    change: (body: Parameters<typeof changeSettings>[1]) =>
      changeSettings(persistence.config, body),
  };
  const backup = createPhoneBackup({
    listService: persistence.listService,
    historyRepository: persistence.historyRepository,
    queueService: persistence.queueService,
    savedFilters,
    settings,
    runTransaction: (work) => persistence.dataDb.transaction(work)(),
  });
  const sync = createPhoneSync({
    syncService: persistence.syncService,
    historyRepository: persistence.historyRepository,
    config: persistence.config,
    canSignIn: false,
    unavailableNote: "Sign-in isn’t available on iPhone yet.",
  });
  const answers = createPhoneAnswers({
    library,
    playback,
    shelf: new PhoneShelf(container, library, mirror, mirror, mirror),
    calendar: createPhoneCalendar({
      container,
      register: (result, lane) => library.register(result, lane),
    }),
    following,
    backup,
    stats: createPhoneStats(persistence.statsService),
    sync,
    settings,
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) settleLibrary();
    else retryWrites();
  });
  window.addEventListener("pagehide", settleLibrary);
  // The page is about to go: stop what plays, then write everything down.
  scriptSide.close = async () => {
    const pending: Promise<unknown>[] = [];
    dispatchEvent(new CustomEvent("kunai:closing", { detail: pending }));
    await Promise.allSettled(pending);
    await hiddenTitles.flush();
    playback.close();
    retryWrites();
    settleAll();
    void Promise.allSettled([tellWidget(library), written()]).then(() => ask({ closed: true }));
  };

  // Taps on a known title don't depend on the popular titles request.
  // A title from yesterday's Home may still need to be registered.
  let refreshing: Promise<unknown> | undefined;
  return async (request) => {
    const stopped = scriptStopped();
    const signal = AbortSignal.any([request.signal, stopped]);
    try {
      const { pathname } = new URL(request.url);
      if (request.method === "GET" && pathname === "/api/local-home")
        return Response.json(library.localHome());
      if (request.method === "GET" && pathname === "/api/shelf")
        return Response.json({
          saved: library.localSaved(),
          favorites: library.localFavorites(),
          queue: library.queueItems(),
          watched: library.watchedCards(),
        });
      if (pathname.startsWith("/g/")) return await playback.media(request);
      const maxBytes = LARGE_BODY_PATHS.has(pathname) ? MAX_BACKUP_BODY_BYTES : MAX_BODY_BYTES;
      const read = await readJsonBody(request, maxBytes, signal);
      if (!read.ok) {
        if (read.reason === "aborted") return refuse("Stopped.", 499);
        return read.reason === "too-large"
          ? refuse("That file is too large.", 413)
          : refuse(BAD_REQUEST, 400);
      }
      const { body } = read;
      if (pathname === "/api/play" && typeof body.key === "string" && !library.known(body.key)) {
        await refreshing;
        signal.throwIfAborted();
      }
      const pending = answers(request, body, PHONE, signal);
      if (pathname === "/api/home") refreshing = pending.catch(() => undefined);
      const answer = await pending;
      if (answer.ok && request.method === "POST") {
        if (pathname === "/api/not-interested") {
          await hiddenTitles.flush();
          retryWrites();
          if (!(await hiddenSaved())) return refuse("Couldn’t save that choice. Try again.", 503);
        }
        if (
          pathname === "/api/save" ||
          pathname === "/api/favorite" ||
          pathname === "/api/queue" ||
          pathname === "/api/watched" ||
          pathname === "/api/watched-bulk" ||
          pathname === "/api/watched-undo" ||
          pathname === "/api/forget" ||
          pathname === "/api/clear-history" ||
          pathname === "/api/follow" ||
          pathname === "/api/library/import"
        ) {
          settleLibrary();
          retryWrites();
          if (!(await librarySaved()))
            return refuse("Couldn’t save to Scriptable. Keep Kunai open and try again.", 503);
        } else if (pathname === "/api/progress") {
          settleLibrary();
          retryWrites();
          if (!(await librarySaved()))
            return refuse("Couldn’t save your place. Reopen Kunai.", 503);
        }
      }
      // The home screen answers with what it has, and says so when the rest failed.
      const lacks =
        !answer.ok || (pathname === "/api/home" && (await answer.clone().json()).failed === true);
      if (stopped.aborted && lacks) return refuse(STOPPED, 503);
      if (pathname === "/api/home") void tellWidget(library).catch(() => {});
      return answer;
    } catch (error) {
      if (request.signal.aborted) return refuse("Stopped.", 499);
      if (stopped.aborted) return refuse(STOPPED, 503);
      console.warn(error instanceof Error ? (error.stack ?? error.message) : String(error));
      return refuse("That did not work. Try again.", 502);
    }
  };
}
