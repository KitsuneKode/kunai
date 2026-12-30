// Proves Finding 11 in real Chromium: focus preservation across redraws,
// newest async answer wins, failed switches revert, and no leaked listeners.
const assert = require("node:assert/strict");
const { join } = require("node:path");

async function openPage(browser, html) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript({ path: join(__dirname, "fixture.js") });
  await page.addInitScript(() => {
    window.addEventListener("load", () => {}, { once: true });
    const installOverrides = () => {
      const baseFetch = window.fetch;
      let statsTimers = [];
      let sourcesState = {
        lanes: [
          {
            lane: "screen",
            label: "Films and series",
            items: [
              { id: "alpha", name: "Alpha", enabled: true, default: true, failing: false },
              { id: "beta", name: "Beta", enabled: true, default: false, failing: false },
              { id: "gamma", name: "Gamma", enabled: true, default: false, failing: false },
            ],
          },
        ],
      };
      let queueState = [
        { id: "q1", card: { key: "spring", title: "Spring", kind: "film", year: "2019" } },
        { id: "q2", card: { key: "sintel", title: "Sintel", kind: "series", year: "2010" } },
      ];
      window.__testControl = {
        failSources: false,
        slowFirstSourcePost: false,
        sourcePostCount: 0,
        statsDelay: { "7d": 250, "30d": 10, all: 10 },
        emptyEpisodes: false,
        calendarDelay: { yours: 250, anime: 10, all: 10 },
        searchDelayMs: 0,
        clearTimers: () => {
          for (const t of statsTimers) clearTimeout(t);
          statsTimers = [];
        },
      };
      Object.defineProperty(window, "fetch", {
        configurable: true,
        get: () => async (input, options) => {
          const url = new URL(input, location.href);
          const body = options?.body ? JSON.parse(options.body) : {};
          if (url.pathname === "/api/filters") {
            const lane = url.searchParams.get("lane") === "anime" ? "anime" : "screen";
            const f = url.searchParams.get("f") || "";
            const state = f.includes("-genre:action")
              ? "not"
              : f.includes("genre:action")
                ? "on"
                : "off";
            const next = state === "off" ? "genre:action" : state === "on" ? "-genre:action" : "";
            return Response.json({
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
                  choices: [{ id: "action", label: "Action", state, next }],
                },
              ],
              chips: f
                ? [
                    {
                      key: "genres",
                      label: state === "not" ? "not Action" : "Action",
                      without: "",
                      excluded: state === "not" || undefined,
                    },
                  ]
                : [],
              canSave: Boolean(f),
              defaultName: "Action",
            });
          }
          if (url.pathname === "/api/stats") {
            const range = url.searchParams.get("range") || "30d";
            const delay = window.__testControl.statsDelay[range] ?? 10;
            await new Promise((resolve, reject) => {
              const id = setTimeout(resolve, delay);
              statsTimers.push(id);
              options?.signal?.addEventListener(
                "abort",
                () => {
                  clearTimeout(id);
                  reject(options.signal.reason ?? new DOMException("Aborted", "AbortError"));
                },
                { once: true },
              );
            });
            const hours = range === "7d" ? 7 : range === "all" ? 99 : 30;
            return Response.json({
              range,
              totalSeconds: hours * 3600,
              completedEpisodes: hours,
              streakDays: 3,
              longestStreak: 5,
              activeDays: 4,
              topShows: [{ title: `Show-${range}`, totalSeconds: hours * 3600, episodeCount: 2 }],
            });
          }
          if (url.pathname === "/api/sources") {
            if (!options?.method || options.method === "GET") {
              return Response.json(structuredClone(sourcesState));
            }
            window.__testControl.sourcePostCount += 1;
            const callNum = window.__testControl.sourcePostCount;
            if (window.__testControl.failSources) {
              return Response.json({ error: "Sources save refused." }, { status: 500 });
            }
            const delay = window.__testControl.slowFirstSourcePost && callNum === 1 ? 220 : 10;
            const lane = sourcesState.lanes[0];
            let snapshot;
            if (Array.isArray(body.order)) {
              const byId = new Map(lane.items.map((item) => [item.id, item]));
              lane.items = body.order.map((id) => byId.get(id)).filter(Boolean);
              snapshot = structuredClone(sourcesState);
            } else if (body.defaultId) {
              lane.items = lane.items.map((item) => ({
                ...item,
                default: item.id === body.defaultId,
              }));
              snapshot = structuredClone(sourcesState);
            } else if (body.id && (body.enabled === true || body.enabled === false)) {
              lane.items = lane.items.map((item) =>
                item.id === body.id ? { ...item, enabled: body.enabled } : item,
              );
              snapshot = structuredClone(sourcesState);
            } else {
              snapshot = structuredClone(sourcesState);
            }
            await new Promise((resolve) => setTimeout(resolve, delay));
            return Response.json(snapshot);
          }
          if (url.pathname === "/api/similar") {
            window.__testControl.similarCalls = (window.__testControl.similarCalls ?? 0) + 1;
            return Response.json({
              cards: [{ key: "sintel", title: "Sintel", kind: "series", year: "2010" }],
            });
          }
          if (url.pathname === "/api/title") {
            window.__testControl.titleCalls = (window.__testControl.titleCalls ?? 0) + 1;
          }
          if (url.pathname === "/api/search" && window.__testControl.searchDelayMs > 0) {
            await new Promise((resolve, reject) => {
              const id = setTimeout(resolve, window.__testControl.searchDelayMs);
              statsTimers.push(id);
              options?.signal?.addEventListener(
                "abort",
                () => {
                  clearTimeout(id);
                  reject(options.signal.reason ?? new DOMException("Aborted", "AbortError"));
                },
                { once: true },
              );
            });
          }
          if (url.pathname === "/api/episodes" && window.__testControl.emptyEpisodes) {
            return Response.json({ episodes: [] });
          }
          if (url.pathname === "/api/calendar") {
            const tab = url.searchParams.get("tab") || "all";
            const delay = window.__testControl.calendarDelay[tab] ?? 10;
            await new Promise((resolve, reject) => {
              const id = setTimeout(resolve, delay);
              statsTimers.push(id);
              options?.signal?.addEventListener(
                "abort",
                () => {
                  clearTimeout(id);
                  reject(options.signal.reason ?? new DOMException("Aborted", "AbortError"));
                },
                { once: true },
              );
            });
            return Response.json({
              tab,
              groups: [
                {
                  label: `Group-${tab}`,
                  items: [
                    {
                      card: { key: "sintel", title: `Cal-${tab}`, kind: "series" },
                      part: "S1 E1",
                      when: "Today",
                    },
                  ],
                },
              ],
            });
          }
          if (url.pathname === "/api/shelf") {
            const base = await baseFetch(input, options);
            const data = await base.json();
            return Response.json({ ...data, queue: structuredClone(queueState) });
          }
          if (url.pathname === "/api/queue") {
            if (body.action === "reorder" && Array.isArray(body.order)) {
              const byId = new Map(queueState.map((item) => [item.id, item]));
              queueState = body.order.map((id) => byId.get(id)).filter(Boolean);
            } else if (body.action === "remove") {
              queueState = queueState.filter((item) => item.id !== body.id);
            } else if (body.action === "clear") {
              queueState = [];
            }
            return Response.json({ queue: structuredClone(queueState) });
          }
          return baseFetch(input, options);
        },
      });
    };
    const timer = setInterval(() => {
      if (window.fetch && window.reports) {
        clearInterval(timer);
        installOverrides();
      }
    }, 5);
  });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://kunai.invalid") return route.abort();
    if (url.pathname === "/")
      return route.fulfill({ body: html, contentType: "text/html; charset=utf-8" });
    return route.abort();
  });
  await page.goto("https://kunai.invalid/");
  await page.waitForSelector(".lead .go");
  return { page, errors };
}

module.exports = async function pageState(browser, html) {
  const { page, errors } = await openPage(browser, html);
  try {
    // 1. Filters: tapping a pill twice keeps focus on the same pill (off -> on -> not).
    await page.locator('[data-tab="search"]').click();
    await page.waitForSelector("button:has-text('Filters')");
    await page.locator("button:has-text('Filters')").click();
    await page.waitForSelector('[data-focus-key="choice:genres:action"]');
    await page.locator('[data-focus-key="choice:genres:action"]').focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-focus-key="choice:genres:action"]')
          ?.getAttribute("data-state") === "on",
    );
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-focus-key")),
      "choice:genres:action",
      "focus must stay on genre pill after first tap (off -> on)",
    );
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-focus-key="choice:genres:action"]')
          ?.getAttribute("data-state") === "not",
    );
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-focus-key")),
      "choice:genres:action",
      "focus must stay on genre pill after second tap (on -> not)",
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".filters-dialog"));

    // 1b. Submitting a new search marks old results stale (dimmed + aria-busy) and blocks taps.
    const searchBox = page.locator("input[type=search]");
    await searchBox.fill("Sintel");
    await searchBox.press("Enter");
    await page.waitForSelector('.found .card:has-text("Sintel")');
    await page.evaluate(() => (window.__testControl.searchDelayMs = 260));
    await searchBox.fill("Spring");
    await searchBox.press("Enter");
    const staleState = await page.evaluate(() => {
      const host = document.querySelector("#view > div");
      const oldCard = document.querySelector(".found .card");
      oldCard?.click();
      return {
        old: host?.classList.contains("old"),
        busy: host?.getAttribute("aria-busy"),
        openedTitle: Boolean(document.querySelector(".details")),
      };
    });
    assert.deepEqual(staleState, { old: true, busy: "true", openedTitle: false });
    await page.waitForFunction(
      () =>
        !document.querySelector("#view > div")?.classList.contains("old") &&
        !document.querySelector("#view > div")?.hasAttribute("aria-busy"),
    );
    await page.evaluate(() => (window.__testControl.searchDelayMs = 0));

    // 2. Stats: range tabs keep focus, and slower 7d response must not overwrite newer All time.
    await page.locator('[data-tab="list"]').click();
    await page.waitForSelector(".shelf-tools button:has-text('Stats')");
    await page.locator(".shelf-tools button:has-text('Stats')").click();
    await page.waitForSelector('[data-focus-key="stats:7d"]');
    await page.waitForFunction(() =>
      document.querySelector(".stat-hero")?.textContent?.includes("30h"),
    );

    await page.locator('[data-focus-key="stats:7d"]').focus();
    await page.keyboard.press("Enter");
    await page.locator('[data-focus-key="stats:all"]').focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() =>
      document.querySelector(".stat-hero")?.textContent?.includes("99h"),
    );
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-focus-key")),
      "stats:all",
      "focus must stay on All time tab after range switch",
    );
    // Wait longer than the slow 7d delay to confirm 7d did not overwrite All time.
    await page.waitForTimeout(320);
    assert.ok(
      await page.evaluate(() => document.querySelector(".stat-hero")?.textContent?.includes("99h")),
      "slower 7d stats response must not overwrite newer All time stats",
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".stat-tabs"));

    // 2b. My list tab ARIA + Calendar rapid tab switch (newest wins).
    assert.equal(
      await page.locator('.shelf-switch [role="tab"][aria-pressed]').count(),
      0,
      "My list role=tab buttons must not set aria-pressed",
    );
    await page.locator('.shelf-switch button:has-text("Calendar")').click();
    await page.waitForSelector(".calendar-list");
    await page.locator('.calendar-tabs button:has-text("Yours")').click();
    await page.locator('.calendar-tabs button:has-text("Anime")').click();
    await page.waitForFunction(() =>
      document.querySelector(".calendar-list")?.textContent?.includes("Cal-anime"),
    );
    await page.waitForTimeout(300);
    assert.ok(
      await page.evaluate(() =>
        document.querySelector(".calendar-list")?.textContent?.includes("Cal-anime"),
      ),
      "slower Calendar tab response must not overwrite newer tab",
    );
    await page.locator('.shelf-switch button:has-text("Saved & history")').click();
    await page.waitForSelector('[data-focus-key="queue:up:q2"]');

    // 2c. Title with no episodes hides bulk mark buttons.
    await page.evaluate(() => (window.__testControl.emptyEpisodes = true));
    await page.locator('.queue-open:has-text("Sintel")').click();
    await page.waitForSelector('.inline-episodes .note:has-text("No episodes listed yet.")');
    assert.equal(
      await page.locator(".episode-bulk").isVisible(),
      false,
      "bulk watched buttons must stay hidden when a season has no episodes",
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".details"));
    await page.evaluate(() => (window.__testControl.emptyEpisodes = false));

    // 3. Up Next queue in shelf.js: moving item to top keeps focus on its enabled move-down fallback.
    await page.waitForSelector('[data-focus-key="queue:up:q2"]');
    await page.locator('[data-focus-key="queue:up:q2"]').focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () => document.querySelector(".queue-list li:first-child strong")?.textContent === "Sintel",
    );
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-focus-key")),
      "queue:down:q2",
      "focus must move to enabled move-down control for the same queue item when move-up disables at top",
    );

    // 4. Sources: focus stays on moved source, newer answer wins, failed toggle & select revert.
    await page.locator('[data-tab="settings"]').click();
    await page.waitForSelector("button:has-text('Manage sources')");
    await page.locator("button:has-text('Manage sources')").click();
    await page.waitForSelector('[data-focus-key="up:screen:gamma"]');

    // Move Gamma up once (index 2 -> 1): focus stays on up:screen:gamma.
    await page.locator('[data-focus-key="up:screen:gamma"]').focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () => document.querySelectorAll(".source-row strong")[1]?.textContent === "Gamma",
    );
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-focus-key")),
      "up:screen:gamma",
      "focus must remain on Move Gamma up while still enabled",
    );
    // Move Gamma up again (index 1 -> 0): up disables, focus stays on down:screen:gamma.
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () => document.querySelectorAll(".source-row strong")[0]?.textContent === "Gamma",
    );
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-focus-key")),
      "down:screen:gamma",
      "focus must fall back to Move Gamma down once Gamma reaches top",
    );

    // Stale async response: trigger slow first request (disable Beta), then fast second (set default Alpha).
    await page.evaluate(() => {
      window.__testControl.sourcePostCount = 0;
      window.__testControl.slowFirstSourcePost = true;
    });
    await page.locator('[data-focus-key="toggle:screen:beta"]').click();
    await page.locator('[data-focus-key="default:screen"]').selectOption("gamma");
    await page.waitForFunction(() =>
      document
        .querySelector(".sources-manager .ok")
        ?.textContent?.includes("Default source updated"),
    );
    await page.waitForTimeout(280);
    assert.equal(
      await page.evaluate(() => document.querySelector('[data-focus-key="default:screen"]')?.value),
      "gamma",
      "stale slow sources response must not overwrite newer state",
    );

    // Failed toggle and failed default select revert cleanly.
    await page.evaluate(() => {
      window.__testControl.slowFirstSourcePost = false;
      window.__testControl.failSources = true;
    });
    const toggleBefore = await page.evaluate(
      () => document.querySelector('[data-focus-key="toggle:screen:alpha"]').checked,
    );
    await page.locator('[data-focus-key="toggle:screen:alpha"]').click();
    await page.waitForFunction(() =>
      document.querySelector(".sources-manager [role=alert]")?.textContent?.includes("refused"),
    );
    assert.equal(
      await page.evaluate(
        () => document.querySelector('[data-focus-key="toggle:screen:alpha"]').checked,
      ),
      toggleBefore,
      "failed source switch must revert back",
    );
    await page.locator('[data-focus-key="default:screen"]').selectOption("alpha");
    await page.waitForFunction(
      () => document.querySelector('[data-focus-key="default:screen"]').value === "gamma",
    );
    await page.keyboard.press("Escape");

    // 5. Backup listener does not leak across Settings visits.
    await page.evaluate(() => {
      window.__saveHits = 0;
      const origAdd = window.addEventListener.bind(window);
      window.__liveSaveListeners = 0;
      window.addEventListener = (type, fn, opts) => {
        if (type === "kunaisavefile") {
          window.__liveSaveListeners += 1;
          opts?.signal?.addEventListener("abort", () => {
            window.__liveSaveListeners -= 1;
          });
        }
        return origAdd(type, fn, opts);
      };
    });
    await page.locator('[data-tab="home"]').click();
    await page.waitForSelector(".lead .go");
    await page.locator('[data-tab="settings"]').click();
    await page.waitForSelector("button:has-text('Export library')");
    assert.equal(await page.evaluate(() => window.__liveSaveListeners), 1);
    await page.locator('[data-tab="home"]').click();
    await page.waitForSelector(".lead .go");
    assert.equal(
      await page.evaluate(() => window.__liveSaveListeners),
      0,
      "leaving Settings must clean up kunaisavefile listener via AbortSignal",
    );

    // 6. Portrait film player shows cached summary and More like this with zero extra requests.
    await page.setViewportSize({ width: 393, height: 852 });
    await page.locator(".lead-picture").click();
    await page.waitForSelector('.details .row h2:has-text("More like this")');
    const beforePlay = await page.evaluate(() => ({
      titleCalls: window.__testControl.titleCalls ?? 0,
      similarCalls: window.__testControl.similarCalls ?? 0,
    }));
    await page.locator(".details .title .go").click();
    await page.waitForSelector("#episodes .player-about .synopsis");
    const filmBody = await page.evaluate(() => ({
      hasSynopsis: Boolean(
        document.querySelector("#episodes .player-about .synopsis")?.textContent?.trim(),
      ),
      hasSimilar: Boolean(document.querySelector("#episodes h2")?.textContent === "More like this"),
      titleCalls: window.__testControl.titleCalls ?? 0,
      similarCalls: window.__testControl.similarCalls ?? 0,
    }));
    assert.deepEqual(filmBody, {
      hasSynopsis: true,
      hasSimilar: true,
      titleCalls: beforePlay.titleCalls,
      similarCalls: beforePlay.similarCalls,
    });
    await page.goBack();
    await page.waitForSelector("#player", { state: "hidden" });
    await page.keyboard.press("Escape");
    await page.waitForSelector(".details", { state: "detached" });

    // 7. Switching Search scope from Series to All removes only type:series and keeps other filters.
    await page.locator('[data-tab="search"]').click();
    await page.waitForSelector(".search-scopes");
    await page.evaluate(() => {
      history.replaceState(null, "", "/?f=type%3Aseries+genre%3Aaction");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await page.waitForSelector('.search-scopes [data-scope="series"][aria-pressed="true"]');
    await page.locator('.search-scopes [data-scope="all"]').click();
    await page.waitForSelector('.search-scopes [data-scope="all"][aria-pressed="true"]');
    assert.equal(
      new URL(page.url()).searchParams.get("f"),
      "genre:action",
      "switching from Series to All must keep non-type filters",
    );

    // 8. Episode buttons do not double-read the episode number from the decorative still.
    await page.locator('[data-tab="home"]').click();
    await page.waitForSelector(".lead .go");
    await page.locator('.card:not(.wide):has-text("Sintel")').first().click();
    await page.waitForSelector(".details .episode-play");
    const epA11y = await page.evaluate(() => {
      const btn = document.querySelector(".details .episode-play");
      const still = btn?.querySelector(".still");
      const photo = document.querySelector(".details .face .photo");
      return {
        stillHidden: still?.getAttribute("aria-hidden"),
        photoHidden: photo ? photo.getAttribute("aria-hidden") : "n/a",
        visibleText: [...(btn?.childNodes ?? [])]
          .filter((n) => !(n instanceof Element && n.getAttribute("aria-hidden") === "true"))
          .map((n) => n.textContent)
          .join("")
          .trim(),
      };
    });
    assert.equal(epA11y.stillHidden, "true", "episode still fallback number must be aria-hidden");
    assert.match(
      epA11y.visibleText,
      /^1\.\s/,
      "episode button must not double-read episode number",
    );
    if (epA11y.photoHidden !== "n/a") {
      assert.equal(epA11y.photoHidden, "true", "cast initial photo must be aria-hidden");
    }
    await page.keyboard.press("Escape");
    await page.waitForSelector(".details", { state: "detached" });

    // 9. 200% text size on a 393px phone keeps targets >= 44px with no clipping or horizontal overflow.
    await page.setViewportSize({ width: 393, height: 852 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    try {
      await page.locator('[data-tab="list"]').click();
      await page.waitForSelector(".queue-open");
      const list200 = await page.evaluate(() => {
        const q = document.querySelector(".queue-open")?.getBoundingClientRect();
        const tabsClipped = [...document.querySelectorAll("#tabs a")].some(
          (a) => a.scrollWidth > a.clientWidth + 2,
        );
        return {
          overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
          queueWidth: Math.round(q?.width ?? 0),
          tabsClipped,
        };
      });
      assert.equal(list200.overflow, false, "My list must not overflow horizontally at 200% text");
      assert.ok(
        list200.queueWidth >= 44,
        `Up Next button too narrow at 200%: ${list200.queueWidth}`,
      );
      assert.equal(list200.tabsClipped, false, "bottom tab labels must not clip at 200% text");

      await page.locator('[data-tab="home"]').click();
      await page.waitForSelector(".lead .go");
      await page.locator('.card:not(.wide):has-text("Sintel")').first().click();
      await page.waitForSelector(".details .episode-play");
      const epClipped = await page.evaluate(() =>
        [...document.querySelectorAll(".details .episode-play")].some(
          (b) => b.scrollWidth > b.clientWidth + 2,
        ),
      );
      assert.equal(epClipped, false, "episode rows must not clip at 200% text");
      await page.locator(".details .title .go").click();
      await page.waitForSelector("#player:not([hidden])");
      const toolsFit = await page.evaluate(() => {
        const skip = document.getElementById("skip");
        const fake = document.createElement("button");
        fake.className = "quiet";
        fake.textContent = "Skip intro";
        skip?.replaceChildren(fake);
        const tools = [...document.querySelectorAll("#player .tools button")].filter(
          (b) => b.getBoundingClientRect().width > 0,
        );
        const outOfBounds = tools.some(
          (b) => b.getBoundingClientRect().right > window.innerWidth + 1,
        );
        skip?.replaceChildren();
        return !outOfBounds;
      });
      assert.equal(
        toolsFit,
        true,
        "player top bar buttons must stay in viewport at 200% text with Skip",
      );
      await page.goBack();
      await page.waitForSelector("#player", { state: "hidden" });
      await page.keyboard.press("Escape");
      await page.waitForSelector(".details", { state: "detached" });
    } finally {
      await cdp.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });
      await cdp.detach();
    }

    assert.deepEqual(errors, []);
    console.log(
      "Page state (focus retention, newest async wins, failed switch revert, listener cleanup) passed",
    );
  } finally {
    await page.close();
  }
};
