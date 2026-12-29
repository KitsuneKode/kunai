// Inject before the page. Exercise the actual single-file build, including SQLite startup,
// with a fake Scriptable disk and a closed catalog. No network requests to providers.
(() => {
  const films = [
    "Spring",
    "Sintel",
    "Tears of Steel",
    "Charge",
    "Sprite Fright",
    "Wing It!",
    "Coffee Run",
    "Hero",
    "Glass Half",
    "Elephants Dream",
    "Big Buck Bunny",
    "Cosmos Laundromat",
  ];
  const cards = films.map((title, i) => {
    const key = title.split(" ")[0].toLowerCase();
    return {
      title,
      key,
      poster: "/art/" + key + ".webp",
      kind: i === 1 ? "series" : i === 7 ? "anime" : "film",
      year: String([2019, 2010, 2012, 2022, 2021, 2023, 2020, 2018, 2015, 2006, 2008, 2015][i]),
    };
  });
  const rows = [
    {
      label: "Continue watching",
      cards: cards.slice(0, 4).map((c, i) => ({
        ...c,
        detail: i === 1 ? "S1 E2 · 7 min left" : "5 min left",
        progress: 0.4 + i * 0.1,
        episode: i === 1 ? { season: 1, episode: 2 } : undefined,
      })),
    },
    ...["Open movies", "Short films", "Animation"].map((label, i) => ({
      label,
      cards: [...cards.slice(4 + i * 2), ...cards.slice(0, 4 + i * 2)],
    })),
  ];
  const nextEpisode = new Map();
  const historyCards = cards.slice(0, 5);
  const progress = new Map();
  const saved = new Set(["sintel", "tears", "wing"]);
  const settings = {
    movieSubtitles: "en",
    seriesSubtitles: "en",
    animeSubtitles: "en",
    movieAudio: "original",
    seriesAudio: "original",
    animeAudio: "original",
    movieQuality: "best",
    seriesQuality: "best",
    animeQuality: "best",
    animeTitlePreference: "english",
    autoNext: true,
    skipIntro: false,
    skipRecap: false,
    skipCredits: false,
    skipFillerEpisodes: true,
    skipRecapEpisodes: false,
  };
  window.reports = [];
  window.plays = [];
  window.shifts = 0;
  if (PerformanceObserver.supportedEntryTypes.includes("layout-shift"))
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.shifts += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  async function answer(input, options) {
    // Stand in for the API only after the real startup work has finished.
    while (window.kunai && !performance.getEntriesByName("kunai", "mark").length)
      await new Promise((done) => setTimeout(done, 10));
    const url = new URL(input, location.href);
    const p = url.searchParams,
      b = JSON.parse(options?.body || "{}");
    const card = cards.find((c) => c.key === (p.get("key") || b.key)) || cards[0];
    const season = Number(p.get("season") || b.season || 1);
    const episode = Number(p.get("episode") || b.episode || 1);
    const session = card.key + "-" + season + "-" + episode;
    const reply = (data) => Response.json(data);
    switch (url.pathname) {
      case "/api/pair":
        (window.pairCodes ??= []).push(b.code);
        if (b.code !== "123456") return Response.json({ error: "Wrong code" }, { status: 403 });
        window.expired = false;
        return reply({});
      case "/api/release":
        (window.retired ??= []).push(b.session);
        return reply({ done: true });
      case "/api/watched":
        window.lastWatched = b;
        nextEpisode.set(card.key, b.on ? episode + 1 : episode);
        return reply({});
      case "/api/asked":
        return reply({
          asked: [{ source: window.updated ? "Archive" : "Studio", state: "asking" }],
        });
      case "/api/home":
        if (sessionStorage.getItem("partial-home")) {
          if (window.partialShown) throw new Error("Offline during retry");
          window.partialShown = true;
          return reply({ rows, failed: true });
        }
        await new Promise((r) => setTimeout(r, 140));
        return reply({ rows });
      case "/api/search": {
        const lane = p.get("lane") === "anime" ? "anime" : "screen";
        const q = (p.get("q") || "").toLowerCase();
        const f = p.get("f") || "";
        (window.searchLog ??= []).push({ lane, f, q });
        if (window.holdSearch) await window.holdSearch;
        const payload = {
          cards: cards.filter(
            (c) =>
              (c.kind === "anime") === (lane === "anime") &&
              (!f.includes("type:series") || c.kind === "series") &&
              (!f.includes("type:movie") || c.kind === "film") &&
              (!q || c.title.toLowerCase().includes(q)),
          ),
          failed: false,
          laneLabel: lane === "anime" ? "Anime" : "Films and series",
        };
        if (f) {
          Object.assign(payload, {
            f,
            canSave: true,
            defaultName: "Filtered",
            chips: [{ key: "genres", label: "Action", without: "" }],
          });
        }
        return reply(payload);
      }
      case "/api/categories": {
        const lane = p.get("lane") === "anime" ? "anime" : "screen";
        return reply({
          lane,
          lanes: [
            { id: "screen", label: "Films and series" },
            { id: "anime", label: "Anime" },
          ],
          sections: [
            {
              id: "genre",
              label: "Genres",
              items: [{ id: "genre:screen:action", name: "Action", f: "genre:action", lane }],
            },
          ],
        });
      }
      case "/api/filters": {
        const lane = p.get("lane") === "anime" ? "anime" : "screen";
        const f = p.get("f") || "";
        return reply({
          lane,
          lanes: [
            { id: "screen", label: "Films and series", f },
            { id: "anime", label: "Anime", f },
          ],
          f,
          groups: [
            {
              key: "genres",
              label: "Genre",
              pick: "many",
              canExclude: true,
              choices: [
                {
                  id: "action",
                  label: "Action",
                  state: f.includes("genre:action") ? "on" : "off",
                  next: f.includes("genre:action") ? "" : "genre:action",
                },
              ],
            },
          ],
          chips: f ? [{ key: "genres", label: "Action", without: "" }] : [],
          canSave: Boolean(f),
          defaultName: "Action",
        });
      }
      case "/api/similar":
        return reply({ cards });
      case "/api/shelf":
        return reply({ saved: cards.filter((c) => saved.has(c.key)), watched: historyCards });
      case "/api/forget":
        historyCards.splice(historyCards.indexOf(card), 1);
        return reply({});
      case "/api/save":
        if (b.on) saved.add(b.key);
        else saved.delete(b.key);
        return reply({});
      case "/api/settings":
        return reply(Object.assign(settings, b));
      case "/api/title":
        return reply({
          card,
          backdrop: ["sintel", "spring"].includes(card.key)
            ? "/art/" + card.key + ".png"
            : card.poster,
          overview:
            card.key === "spring"
              ? "A shepherd and her dog wake ancient spirits in a mountain valley."
              : "On a journey through the mountains, a traveler follows the trail of a lost friend.",
          facts: [card.year, "14 min"],
          genres: ["Adventure"],
          seasons: card.kind === "film" ? [] : [1, 2],
          finished: window.movieFinished,
          saved: saved.has(card.key),
          cast: [],
          next: {
            season: 1,
            episode: nextEpisode.get(card.key) ?? 1,
            resumeSeconds: window.movieResume ?? progress.get(session) ?? 12,
          },
        });
      case "/api/marks":
        return reply({ marks: [{ season, episode: 3, mark: "filler" }] });
      case "/api/episodes":
        return reply({
          episodes: (window.longSeason
            ? Array.from({ length: 65 }, (_, i) => "Episode " + (i + 1))
            : ["The journey", "Snowfall", "A visitor", "First light"]
          ).map((name, i) => ({
            name,
            season,
            episode: i + 1,
            still: cards[(i + season) % cards.length].poster,
            finished: window.marked === season + "-" + (i + 1),
            minutes: 14,
          })),
        });
      case "/api/around":
        return reply({ after: { season, episode: episode + 1 } });
      case "/api/skips":
        return reply({ skips: [{ kind: "intro", from: 10, to: 21, alone: false }] });
      case "/api/elsewhere":
        return reply({
          address: "https://player.invalid/frame",
          title: card.title,
          session,
          start: 12,
          autoNext: Boolean(window.autoplay),
        });
      case "/pending.mp4":
        window.rangeStarted = true;
        return new Promise((_, reject) =>
          options.signal.addEventListener(
            "abort",
            () => {
              window.rangeStopped = true;
              reject(options.signal.reason);
            },
            { once: true },
          ),
        );
      case "/api/play":
        performance.mark("fixture-play");
        window.plays.push(b);
        if (window.expired)
          return Response.json({ pair: true, error: "Pair again" }, { status: 401 });
        if (window.waiting || (window.stallSource && b.source)) {
          return new Promise((_, reject) =>
            options.signal.addEventListener("abort", () => reject(options.signal.reason), {
              once: true,
            }),
          );
        }
        if (window.noSource)
          return Response.json({ error: "No source answered." }, { status: 502 });
        return reply({
          session,
          media: window.pendingFile ? "/pending.mp4" : "/test.mp4",
          direct: window.pendingFile || window.pieces ? undefined : "/test.mp4",
          kind: "file",
          title: card.title,
          detail: b.episode ? "S" + season + " E" + episode : "",
          start: b.start ?? progress.get(session) ?? 12,
          source: b.source || "Studio",
          sourceId: b.source || "Studio",
          sources: ["Studio", "Archive"].map((id) => ({ id, name: id })),
          subtitles: [],
          autoNext: Boolean(window.autoplay),
          audio: card.kind === "anime" ? "original" : undefined,
        });
      case "/api/progress":
        window.reports.push(b);
        progress.set(b.session, b.position);
        return reply({ finished: false });
      default:
        return reply({});
    }
  }
  Object.defineProperty(window, "fetch", { configurable: true, get: () => answer, set: () => {} });
  const ready = setInterval(() => {
    if (!window.kunai) return;
    clearInterval(ready);
    function next() {
      window.kunai.next((raw) => {
        const { id, read, fetch } = JSON.parse(raw);
        if (fetch) throw new Error("Unexpected external request");
        window.kunai.reply(id, read ? 404 : 200, "", {}, "");
        queueMicrotask(next);
      });
    }
    next();
  }, 5);
})();
