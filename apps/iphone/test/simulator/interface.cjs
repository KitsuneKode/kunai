// Offline phone simulator. Use playwright-core and an installed Chromium. The only
// video is a silent, locally generated MP4. All other requests fail closed.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { tmpdir } = require("node:os");
const { readFileSync, mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { chromium } = require("playwright-core");

async function exercise(page, width, height) {
  const click = (selector) => page.locator(selector).first().click();
  const tab = (name) => click('[data-tab="' + name + '"]');
  const active = () => page.locator("[role=dialog]:not([inert]):visible");
  const until = (check) => page.waitForFunction(check);
  const back = async (name) => {
    await page.goBack();
    await until(() => !document.querySelector("#player:not([hidden]):not([inert])"));
    assert.equal(await active().getAttribute("aria-label"), name);
  };
  await page.goto("https://kunai.invalid/");
  await page.waitForSelector(".lead .go");
  await page.evaluate(() => scrollTo(0, 240));
  await tab("search");
  const input = page.locator("input[type=search]");
  await click('[data-scope="series"]');
  await input.fill("Sintel");
  await page.waitForSelector(".found .card");
  assert.equal(await page.evaluate(() => window.searchLog.at(-1).f), "type:series");
  // A submitted query should retire the previous cards before the network
  // replies. Edits during the typing debounce are covered separately below.
  await page.evaluate(() => {
    window.holdSearch = new Promise((resolve) => (window.resumeSearch = resolve));
    const field = document.querySelector("input[type=search]");
    field.value = "Spring";
    field.form.requestSubmit();
  });
  await until(() => window.searchLog.at(-1)?.q === "spring");
  assert.equal(
    await page
      .locator(".found button.card:not([inert])")
      .evaluateAll((cards) => cards.filter((card) => !card.closest("[inert]")).length),
    0,
    "the previous search must no longer offer a title",
  );
  await page.evaluate(() => window.resumeSearch());
  await page.waitForSelector("#view [role=alert]");
  await input.fill("Sintel");
  await page.waitForSelector(".found .card");
  await click('[data-scope="movie"]');
  await page.waitForSelector("#view [role=alert]");
  assert.equal(await input.inputValue(), "Sintel");
  await click('[data-scope="anime"]');
  await page.waitForFunction(() => window.searchLog.at(-1)?.lane === "anime");
  await click('[data-scope="all"]');
  await page.waitForSelector(".found .card");
  await tab("list");
  await tab("search");
  assert.equal(await input.inputValue(), "Sintel");
  await click(".found .card");
  await click('[data-season="2"]');
  await click(".panel .episode-play");
  await until(() => document.querySelector("video").currentTime > 12);
  assert.equal(await active().getAttribute("aria-label"), "Player");
  assert.ok(await page.locator("#tabs").evaluate((node) => node.inert));
  await page.evaluate(() => {
    const v = document.querySelector("#video");
    v.pause();
    v.currentTime = 33;
  });
  await until(() =>
    window.reports.some((r) => r.state === "seeked" && Math.abs(r.position - 33) < 0.1),
  );
  await until(() => window.reports.some((r) => r.state === "paused"));
  assert.equal(
    await page.evaluate(() => {
      const count = window.reports.length;
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
      delete document.hidden;
      return window.reports.length - count;
    }),
    0,
  );
  const wide = async (fit) => {
    await page.waitForFunction((mode) => {
      const video = document.querySelector("#video");
      const rect = video.getBoundingClientRect();
      return (
        Math.abs(rect.width - innerWidth) < 2 &&
        Math.abs(rect.height - innerHeight) < 2 &&
        Math.abs(rect.x) < 2 &&
        Math.abs(rect.y) < 2 &&
        getComputedStyle(video).objectFit === mode &&
        !document.querySelector("#playing").getClientRects().length &&
        !document.querySelector("#episodes").getClientRects().length
      );
    }, fit);
  };
  await click('[aria-label="Watch sideways"]');
  await wide("contain");
  await click('.timeline [aria-label="Quality"]');
  await page.waitForSelector(".quality-options");
  assert.match(await page.locator(".quality-options").innerText(), /180p/);
  await click('[aria-label="Close Quality"]');
  await until(() => !document.querySelector("#player").inert);
  await click('[aria-label="Fill screen"]');
  await wide("cover");
  // Replacing an audio or video source also empties the element.
  await page.evaluate(() => document.querySelector("#video").dispatchEvent(new Event("emptied")));
  await wide("cover");
  await click('[aria-label="Fit video"]');
  await wide("contain");
  await click('[aria-label="Return to portrait"]');
  await page.waitForSelector("#playing");
  // Simulate the WebKit event contract and a host refusing native fullscreen.
  await page.evaluate(() => {
    const v = document.querySelector("#video");
    v.webkitEnterFullscreen = () => v.dispatchEvent(new Event("webkitbeginfullscreen"));
    v.webkitExitFullscreen = () => v.dispatchEvent(new Event("webkitendfullscreen"));
  });
  await click('[aria-label="Full screen"]');
  await click('[aria-label="Exit full screen"]');
  await page.evaluate(() => {
    document.querySelector("#video").webkitEnterFullscreen = () => {
      throw new Error("denied");
    };
  });
  await click('[aria-label="Full screen"]');
  await wide("contain");
  await page.evaluate(() => {
    const v = document.querySelector("#video");
    delete v.webkitEnterFullscreen;
    delete v.webkitExitFullscreen;
  });
  await page.setViewportSize({ width: height, height: width });
  await until(() => !document.querySelector("#player").classList.contains("sideways"));
  await until(() => innerWidth > innerHeight);
  await wide("contain");
  await click('[aria-label="Show details"]');
  await page.waitForSelector("#playing");
  await click('[aria-label="Watch full window"]');
  await wide("contain");
  await click('[aria-label="Fill screen"]');
  await wide("cover");
  assert.equal(await page.evaluate(() => window.plays.length), 1);
  assert.ok(
    await page.evaluate(() => Math.abs(document.querySelector("#video").currentTime - 33) < 0.1),
  );
  const close = await page.locator('[aria-label="Close player"]').boundingBox();
  assert.ok(close && close.y >= 0 && close.y + close.height <= width);
  await click('.tools [aria-label="Playback options"]');
  assert.equal(await active().getAttribute("aria-label"), "Playback options");
  await page.keyboard.press("Escape");
  await until(() => !document.querySelector("#player").inert);
  await page.setViewportSize({ width, height });
  await back("Title");
  assert.equal(await page.locator('[data-season="2"][aria-pressed=true]').count(), 1);
  await click(".panel .episode-play");
  await until(() => document.querySelector("#video").currentTime > 33);
  assert.ok(await page.evaluate(() => document.querySelector("#video").currentTime < 36));
  assert.equal(await page.evaluate(() => window.plays.at(-1).source), "Studio");
  await back("Title");
  // The leading edge belongs to Back. A drag from the center must leave the sheet open.
  const swipe = (x) =>
    page.locator(".details .backdrop").evaluate((target, start) => {
      for (const type of ["touchstart", "touchend"]) {
        const point = new Touch({
          identifier: 7,
          target,
          clientX: type === "touchstart" ? start : start + 110,
          clientY: 110,
        });
        target.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            touches: type === "touchstart" ? [point] : [],
            changedTouches: [point],
          }),
        );
      }
    }, x);
  await swipe(90);
  assert.equal(await active().getAttribute("aria-label"), "Title");
  await swipe(6);
  await until(() => !document.querySelector("#view").inert);
  assert.ok(await page.evaluate(() => document.activeElement.matches(".found .card")));
  await input.fill("S");
  await until(() => new URLSearchParams(location.search).get("q") === "S");
  await tab("home");
  await until(() => scrollY === 240);
  await page.evaluate(() => {
    window.noSource = true;
    scrollTo(0, 0);
  });
  await click(".lead .go");
  await page.waitForSelector("#player [role=alert]");
  await page.evaluate(() => (window.noSource = false));
  await click("#playing .go");
  await until(() => document.querySelector("#video").currentTime > 12);
  await page.goBack();
  await until(() => !document.querySelector("#view").inert);
  console.log(
    width,
    "tabs, scroll, nested Back, edge swipe, focus, season, rotation, seek, resume and retry passed",
  );
}

// Exercise the WebView history stack with the platform's multi-entry Back action.
async function regressions(page, clip, width, height) {
  const click = (selector) => page.locator(selector).first().click();
  const home = async () => {
    await page.goto("https://kunai.invalid/");
    await page.waitForSelector(".lead .go");
  };
  const check = (name, actual) => {
    assert.ok(actual, name);
    console.log(width, name);
  };
  await home();
  await click('[data-tab="search"]');
  await click(".genres button");
  await page.waitForSelector(".chips-list .chip");
  await page.goBack();
  await page.waitForSelector(".genres");
  await page.goBack();
  check("category consumes one entry", (await page.locator("#view .home").count()) === 1);
  await home();
  await click('[data-tab="search"]');
  await page.fill("input[type=search]", "Spring");
  await click(".found .card");
  await click(".title .go");
  await page.evaluate(() => history.go(-4));
  await page.waitForFunction(() => !location.search && !document.querySelector("#view").inert);
  check("multi-entry Back returns to Home", (await page.locator("#view .home").count()) === 1);
  await home();
  await click('[data-tab="list"]');
  const neighbor = await page.locator(".kept .card").nth(1).elementHandle();
  await click(".remove");
  await click(".source .go");
  await page.waitForFunction(() => !document.querySelector("#view").inert);
  check(
    "remove keeps neighbor mounted and focused",
    await neighbor.evaluate((n) => n.isConnected && document.activeElement === n),
  );

  await home();
  await page.evaluate(() => {
    window.youtubeTargets = [];
    window.KunaiInside.openOutside = (address) => window.youtubeTargets.push(address);
  });
  await page.getByRole("button", { name: "Sources", exact: true }).click();
  await page.getByRole("button", { name: /^YouTube/ }).click();
  const youtube = page.getByRole("searchbox", { name: "Search YouTube" });
  await youtube.fill("https://www.youtube.com/redirect?q=https://example.invalid/");
  await youtube.press("Enter");
  assert.deepEqual(await page.evaluate(() => window.youtubeTargets), []);
  assert.ok(await page.locator("form.source [role=alert]").innerText());
  await youtube.fill("A & B <live>");
  await youtube.press("Enter");
  await youtube.fill("https://youtu.be/jNQXAC9IVRw?si=test");
  await youtube.press("Enter");
  assert.deepEqual(await page.evaluate(() => window.youtubeTargets), [
    "https://www.youtube.com/results?search_query=A%20%26%20B%20%3Clive%3E",
    "https://www.youtube.com/watch?v=jNQXAC9IVRw",
  ]);
  check(
    "YouTube clears the warning after a valid handoff",
    (await page.locator("form.source [role=alert]").textContent()) === "",
  );

  await home();
  await page.evaluate(() => {
    window.noSource = true;
    Object.defineProperty(navigator, "clipboard", { value: undefined });
  });
  await click(".lead .go");
  await page.waitForSelector("#playing summary");
  await page.focus("#playing .actions button:last-child");
  await page.keyboard.press("Tab");
  check(
    "Tab reaches source details",
    await page.evaluate(() => document.activeElement.matches("summary")),
  );
  await click("#playing summary");
  await click("#playing details button");
  await page.focus("#playing textarea");
  await page.keyboard.press("Tab");
  check(
    "report wraps to retry",
    await page.evaluate(() => document.activeElement.matches("#playing .go")),
  );

  await home();
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      HTMLMediaElement.prototype.play = play;
      return Promise.reject(new DOMException("Gesture required", "NotAllowedError"));
    };
  });
  await page.getByRole("button", { name: "Sources", exact: true }).click();
  await page.getByRole("button", { name: /^Files/ }).click();
  await page
    .locator("input[type=file]")
    .setInputFiles({ name: "sample.mp4", mimeType: "video/mp4", buffer: clip });
  await page.waitForSelector(".source video + [role=alert]:not(:empty)");
  await page.locator(".source video").evaluate((v) => v.play());
  check(
    "manual play clears autoplay warning",
    (await page.locator(".source video + [role=alert]").textContent()) === "",
  );

  await home();
  // Inject an inset only in this test. Desktop headless Chromium normally reports zero.
  await page.evaluate(() => {
    const css = document.querySelector("style");
    css.textContent = css.textContent.replaceAll("env(safe-area-inset-bottom)", "34px");
  });
  await click(".lead .go");
  await page.waitForSelector("#skip button");
  await page.evaluate(() => document.querySelector("#video").pause());
  check(
    "portrait uses full video height",
    await page.locator(".transport").evaluate((n) => getComputedStyle(n).paddingBottom === "0px"),
  );
  await page.setViewportSize({ width: height, height: width });
  await page.waitForFunction(() => innerWidth > innerHeight);
  check(
    "Skip clears landscape timeline",
    await page.evaluate(
      () =>
        document.querySelector("#skip").getBoundingClientRect().bottom <=
        document.querySelector(".timeline").getBoundingClientRect().top,
    ),
  );
  await page.setViewportSize({ width, height });
  await page.goBack();
  await page.waitForFunction(() => document.querySelector("#player").hidden);
  // Fire just the watchdog. No wall-clock sleeps or changes to the media clock.
  await page.evaluate(() => {
    window.stallSource = true;
    const schedule = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 30000) {
        window.budgets = (window.budgets ?? 0) + 1;
        window.expireBudget = fn;
        return 0;
      }
      if (ms === 7000) {
        window.expire = fn;
        return 0;
      }
      return schedule(fn, ms, ...args);
    };
  });
  await click(".lead .go");
  await page.waitForFunction(
    () => window.plays.length === 2 && window.plays[1].source === "Studio",
  );
  // currentTime can jump on a resume seek before the player has remembered
  // the working source. Require the new playing event before leaving it.
  await page.evaluate(() => {
    window.reports.length = 0;
    window.expire();
  });
  await page.waitForFunction(
    () => window.plays.length > 2 || document.querySelector("#playing [role=alert]"),
  );
  check(
    "cached source timeout falls back once",
    await page.evaluate(
      () =>
        window.plays.length === 3 && !window.plays[2].source && window.plays[2].avoid === "Studio",
    ),
  );
  await page.waitForFunction(
    () =>
      document.querySelector("#video").currentTime > 12 &&
      window.reports.some((report) => report.state === "playing"),
  );
  assert.equal(await page.evaluate(() => window.budgets), 1);
  await page.goBack();
  await page.waitForSelector("#player", { state: "hidden" });
  await page.evaluate(() => (window.waiting = true));
  await click(".lead .go");
  await page.waitForFunction(() => window.plays.length === 4);
  assert.equal(await page.evaluate(() => window.plays[3].source), "Studio");
  await page.evaluate(() => window.expire());
  await page.waitForFunction(() => window.plays.length === 5);
  await page.evaluate(() => window.expireBudget());
  await page.waitForSelector("#playing [role=alert]");
  assert.equal(await page.evaluate(() => window.budgets), 2);
  assert.match(await page.locator("#playing [role=alert]").innerText(), /30 seconds/);
  await page.evaluate(() => (window.waiting = false));
  await click("#playing .go");
  await page.waitForFunction(() => document.querySelector("#video").currentTime > 12);
  console.log(width, "one deadline covers remembered and automatic sources, retry plays");
}

// Transitions that originate outside the currently focused sheet.
async function transitions(page, width) {
  const click = (selector) => page.locator(selector).first().click();
  await page.goto("https://kunai.invalid/");
  await page.waitForSelector(".lead .go");
  await click('[data-tab="search"]');
  await page.fill('input[type="search"]', "Sintel");
  await click(".found .card");
  await page.waitForSelector(".title .go");
  const depth = await page.evaluate(() => history.length);
  await page.goBack();
  await page.waitForSelector(".details", { state: "detached" });
  await page.goForward();
  await page.waitForSelector(".title .go");
  assert.equal(await page.evaluate(() => history.length), depth);
  assert.equal(await page.locator("#view input[type=search]").inputValue(), "Sintel");
  await click(".episodes .tick");
  await page.waitForFunction(() =>
    document.querySelector(".title .go").textContent.includes("S1 E2"),
  );
  await page.evaluate(() => {
    const set = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
    navigator.mediaSession.setActionHandler = (action, handler) => {
      if (action === "nexttrack") window.nextEpisode = handler;
      set(action, handler);
    };
  });
  await click(".title .go");
  await page.waitForFunction(() => !!window.nextEpisode);
  assert.equal(await page.evaluate(() => window.plays[0].episode), 2);
  await click(".options-button");
  await page.evaluate(() => window.nextEpisode());
  await page.waitForFunction(
    () => window.plays[1]?.episode === 3 && !document.querySelector("#player").inert,
  );
  assert.equal(await page.locator(".choices").count(), 0);
  await page.goBack();
  await page.waitForSelector("#player", { state: "hidden" });
  assert.equal(await page.locator(".details:not([inert])").count(), 1);
  // Losing the session while a title is open must return to the original results.
  await page.evaluate(() => (window.expired = true));
  await click(".title .go");
  await page.waitForSelector(".pair");
  await page.fill("[name=code]", "123456");
  await click(".pair .go");
  await page.waitForSelector(".found .card");
  assert.equal(await page.evaluate(() => location.search), "?q=Sintel");
  assert.equal(await page.evaluate(() => Boolean(history.state?.layer)), false);
  assert.equal(await page.locator("[role=dialog]:visible").count(), 0);
  console.log(
    width,
    "Forward, watched primary action, remote next with options and re-pairing passed",
  );
  await page.goto("https://kunai.invalid/");
  await page.waitForSelector(".lead .go");
  await page.evaluate(() => (window.waiting = true));
  await click(".lead .go");
  await click("#playing summary");
  await page.focus("#playing summary");
  await page.evaluate(() => (window.updated = true));
  await page.waitForFunction(() =>
    document.querySelector(".asked")?.textContent.includes("Archive"),
  );
  await page.waitForSelector("#playing button[data-wait]");
  assert.ok(
    await page.evaluate(
      () =>
        document.activeElement.matches("summary") &&
        document.querySelector("#playing details").open,
    ),
  );
  assert.equal(await page.locator(".transport").isVisible(), false);
  await page.goBack();
  await page.waitForSelector("#player", { state: "hidden" });
  await page.evaluate(() => {
    window.waiting = false;
    const matches = Element.prototype.matches;
    Element.prototype.matches = function (selector) {
      if (selector.includes(":has(")) throw new SyntaxError("unsupported selector");
      return matches.call(this, selector);
    };
  });
  await click(".lead .go");
  await page.waitForSelector("#skip button");
  assert.ok(
    await page.evaluate(() => !document.querySelector("style").textContent.includes(":has(")),
  );
  await click('[aria-label="Lock controls"]');
  assert.equal(await page.locator(".timeline").isVisible(), false);
  await click('[aria-label="Unlock controls"]');
  await page.evaluate(() => document.documentElement.classList.add("small-window"));
  assert.equal(await page.locator(".transport").isVisible(), false);
  await page.evaluate(() => document.documentElement.classList.remove("small-window"));
  await page.waitForSelector(".transport.asleep", { state: "attached" });
  console.log(width, "focused fallback, cover, lock, small window and idle controls passed");
}

// Keep the web player and file readers fully offline, including during a stalled replacement.
async function playerEdges(page, width, height) {
  const click = (selector) => page.locator(selector).first().click();
  const home = async () => {
    await page.goto("https://kunai.invalid/");
    await page.waitForSelector(".lead .go");
  };
  const checks = {};
  await home();
  await page.evaluate(() => (window.noSource = true));
  await click(".lead .go");
  await page.getByRole("button", { name: "Use the web player" }).click();
  await page.waitForSelector("#screen iframe");
  await page.setViewportSize({ width: height, height: width });
  await page.waitForFunction(() => innerWidth > innerHeight);
  checks.fullFrame = await page.evaluate(() => {
    const frame = document.querySelector("#screen iframe").getBoundingClientRect();
    const box = document.querySelector("#screen").getBoundingClientRect();
    return (
      frame.bottom <= box.bottom + 1 &&
      frame.bottom <= innerHeight + 1 &&
      frame.height >= innerHeight - 1
    );
  });
  await page.setViewportSize({ width, height });
  await home();
  await click('[data-tab="search"]');
  await page.fill("input[type=search]", "Sintel");
  await click(".found .card");
  await page.waitForSelector(".panel .episode-play");
  await page
    .locator(".panel .episode-play")
    .first()
    .evaluate((button) => {
      for (const type of ["touchstart", "touchend"]) {
        const point = new Touch({
          identifier: 1,
          target: button,
          clientX: type === "touchstart" ? 6 : 130,
          clientY: 410,
        });
        button.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            touches: type === "touchstart" ? [point] : [],
            changedTouches: [point],
          }),
        );
      }
    });
  await page.waitForFunction(() => !document.querySelector(".details"));
  checks.episodeBack = await page.evaluate(
    () => !document.querySelector("#view").inert && !window.plays.length,
  );
  await home();
  await page.evaluate(() => {
    window.pieces = true;
    // Simulate the attachment and disposal contract while decoding the local sample.
    window.KunaiInside.playFile = async (video, url, start, onTrouble, signal, register) => {
      register({
        tracks: [
          { language: "ja", label: "" },
          { language: "hi", label: "Hindi" },
        ],
        selected: 0,
        choose(index) {
          window.chosenTrack = index;
          return true;
        },
      });
      video.src = url;
      return () => (window.released = true);
    };
  });
  await click(".lead .go");
  await page.waitForSelector("#skip button");
  await page.evaluate(() => document.querySelector("#video").pause());
  // Portrait keeps one options button (beside the title), hiding the duplicate in .tools.
  assert.equal(await page.locator('.tools button[data-icon="settings"]').isVisible(), false);
  assert.equal(await page.locator("#playing .options-button").isVisible(), true);
  await click("#playing .options-button");
  const tracks = page.getByRole("combobox", { name: "Audio track", exact: true });
  await tracks.selectOption({ label: "Hindi" });
  assert.equal(await page.evaluate(() => window.chosenTrack), 1);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("#player").inert);
  checks.unchangedScrub = await page.locator(".timeline input").evaluate(async (seek) => {
    const start = seek.value;
    for (const value of ["25", start]) {
      seek.value = value;
      seek.dispatchEvent(new Event("input", { bubbles: true }));
    }
    seek.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    await new Promise(requestAnimationFrame);
    return (
      document.querySelector(".bubble").hidden &&
      !document.querySelector("#screen").classList.contains("scrubbing") &&
      getComputedStyle(document.querySelector("#skip")).visibility === "visible"
    );
  });
  await page.locator(".timeline input").evaluate((seek) => {
    seek.value = "26";
    seek.dispatchEvent(new Event("input", { bubbles: true }));
    seek.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    seek.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForFunction(() =>
    window.reports.some((r) => r.state === "seeked" && r.position === 26),
  );
  await page.evaluate(() => (window.waiting = true));
  await click(".options-button");
  await page.getByRole("combobox", { name: "Source", exact: true }).selectOption("Archive");
  await page.waitForFunction(() => window.plays.length === 2);
  checks.releasedBeforeLookup = await page.evaluate(
    () =>
      !!window.released &&
      !document.querySelector("#video").hasAttribute("src") &&
      window.plays[1].start === 26,
  );
  await home();
  await page.evaluate(() => (window.pendingFile = true));
  await click(".lead .go");
  await page.waitForFunction(() => window.rangeStarted);
  await page.evaluate(() => (window.waiting = true));
  await click(".options-button");
  await page.getByRole("button", { name: "Try another version", exact: true }).click();
  await page.waitForFunction(() => window.plays.length === 2);
  checks.abortedPendingRange = await page.evaluate(
    () => !!window.rangeStopped && window.plays[1].failed === "spring-1-1",
  );
  console.log(width, checks);
  assert.ok(Object.values(checks).every(Boolean));
}

// A WebView loaded from an HTML string can accept the URL but discard history.state.
async function withoutHistory(page) {
  const click = (selector) => page.locator(selector).first().click();
  await page.goto("https://kunai.invalid/");
  await page.waitForSelector(".lead .go");
  await page.evaluate(() => {
    history.pushState = (_, title, url) => history.replaceState(null, title, url);
  });
  await click('[data-tab="search"]');
  await page.fill('input[type="search"]', "Sintel");
  await click(".found .card");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await click('[aria-label="Close More"]');
  await page.waitForSelector(".title .go");
  assert.equal(await page.evaluate(() => location.search), "?title=sintel");
  await click(".details .handle button");
  await page.waitForSelector(".details", { state: "detached" });
  assert.equal(await page.evaluate(() => location.search), "?q=Sintel");
  await click(".found .card");
  await page.evaluate(() => (window.expired = true));
  await click(".title .go");
  await page.fill("[name=code]", "123456");
  await click(".pair .go");
  await page.waitForSelector(".found .card");
  assert.equal(await page.evaluate(() => location.search), "?q=Sintel");
  console.log("Nested dismissal and re-pairing without browser history passed");
}

async function compactPhone(page) {
  const click = (selector) => page.locator(selector).first().click();
  const fits = async (selector) => {
    const fitsWidth = await page
      .locator(selector)
      .first()
      .evaluate((node) => {
        const rect = node.getBoundingClientRect();
        return (
          rect.left >= 0 && rect.right <= innerWidth && node.scrollWidth <= node.clientWidth + 1
        );
      });
    assert.ok(fitsWidth, selector + " fits on the phone");
  };
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("https://kunai.invalid/");
  await page.waitForSelector(".lead .go");
  await page.evaluate(() => (document.documentElement.style.fontSize = "22px"));
  await fits("#view");
  await click('[data-tab="search"]');
  await fits("input[type=search]");
  await fits("#view");
  await page.fill('input[type="search"]', "Sintel");
  await click(".found .card");
  await page.waitForSelector(".title .go");
  await fits(".title");
  await page.evaluate(() => (window.noSource = true));
  await click(".title .go");
  await page.waitForSelector("#playing [role=alert]");
  await fits("#playing");
  await page.setViewportSize({ width: 568, height: 320 });
  await page.waitForFunction(() => innerWidth > innerHeight);
  await page.waitForFunction(
    () => document.querySelector("#playing .go").getBoundingClientRect().bottom <= innerHeight,
  );
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => (window.expired = true));
  await click("#playing .go");
  await page.waitForSelector(".pair");
  await fits(".pair");
  await page.fill("[name=code]", "123");
  await click(".pair .go");
  assert.match(await page.locator("#said").textContent(), /six digits/);
  assert.equal(await page.evaluate(() => window.pairCodes), undefined);
  await page.fill("[name=code]", "000000");
  await click(".pair .go");
  await page.waitForSelector(".pair input:enabled");
  assert.match(await page.locator("#said").textContent(), /wrong code/i);
  await page.locator("[name=code]").evaluate((input) => {
    const data = new DataTransfer();
    data.setData("text/plain", "123 456");
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, cancelable: true }));
    input.form.requestSubmit();
  });
  await page.waitForSelector(".found .card");
  assert.deepEqual(await page.evaluate(() => window.pairCodes), ["000000", "123456"]);
  assert.equal(await page.evaluate(() => location.search), "?q=Sintel");
  console.log(
    "320px large text, landscape recovery, validated one-shot paste and restored search passed",
  );
}

async function recoveryChecks(page) {
  const checks = {};
  const click = (selector) => page.locator(selector).first().click();
  const home = async () => {
    await page.goto("https://kunai.invalid/");
    await page.waitForSelector(".lead .go");
  };
  await page.evaluate(() => {
    localStorage.removeItem("kunai-home");
    sessionStorage.setItem("partial-home", "1");
  });
  await home();
  await click(".home .note button");
  await page.waitForSelector(".home .notice");
  checks.retainedRows = await page.evaluate(() => {
    sessionStorage.removeItem("partial-home");
    return !!document.querySelector(".home .lead .go") && !document.querySelector(".home .bones");
  });

  await home();
  await page.evaluate(() => {
    window.pendingFile = true;
    const schedule = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 30000) {
        window.expireBudget = fn;
        return 0;
      }
      return schedule(fn, ms, ...args);
    };
  });
  await click(".lead .go");
  await page.waitForFunction(() => window.rangeStarted);
  await page.evaluate(() => window.expireBudget());
  await page.waitForSelector("#playing [role=alert]");
  checks.retired = await page.evaluate(
    () => window.retired?.join() === "spring-1-1" && !window.reports.length,
  );

  await home();
  await click('[data-tab="search"]');
  await page.fill("input[type=search]", "Sintel");
  await page.waitForSelector(".found .card");
  await page.evaluate(() => {
    window.longSeason = true;
    const schedule = window.setTimeout,
      cancel = window.clearTimeout;
    let queued;
    window.setTimeout = (fn, ms, ...args) => {
      if (ms !== 210) return schedule(fn, ms, ...args);
      queued = fn;
      return -1;
    };
    window.clearTimeout = (id) => {
      if (id === -1) queued = null;
      else cancel(id);
    };
    const field = document.querySelector("input[type=search]");
    field.value = "Spring";
    field.dispatchEvent(new Event("input"));
    if (!queued) throw Error("missing debounce");
    document.querySelector(".found .card").click();
    window.setTimeout = schedule;
    window.clearTimeout = cancel;
    queued?.();
  });
  await page.waitForSelector(".title .go");
  checks.search = await page.evaluate(
    () =>
      location.search === "?title=sintel" &&
      document.querySelector("input[type=search]").value === "Sintel",
  );
  await click('[data-season="2"]');
  await click(".ranges button:nth-child(2)");
  await page.evaluate(() => {
    window.marked = "2-51";
    dispatchEvent(new CustomEvent("librarychange", { detail: "sintel" }));
  });
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="Episode 51 watched"]')?.getAttribute("aria-pressed") ===
      "true",
  );
  checks.episode = await page.evaluate(
    () =>
      document.querySelector('[data-season="2"]').getAttribute("aria-pressed") === "true" &&
      document.querySelector('[aria-label="Episode 51 watched"]').getAttribute("aria-pressed") ===
        "true",
  );

  await home();
  await page.evaluate(() => (window.movieResume = 0));
  await click(".lead-picture");
  await page.waitForSelector(".title .go");
  const restart = page.getByRole("button", { name: "Play from the start" });
  const watched = page.getByRole("button", { name: "Watched", exact: true });
  /** The less common actions sit behind More. */
  const inMore = async (look) => {
    await page.getByRole("button", { name: "More", exact: true }).click();
    const favorite = page.getByRole("button", { name: "Favorite", exact: true });
    await favorite.waitFor();
    const seen = await look();
    await page.keyboard.press("Escape");
    await favorite.waitFor({ state: "hidden" });
    return seen;
  };
  assert.equal(await inMore(() => restart.isVisible()), false);
  await page.evaluate(() => {
    window.movieResume = 74;
    dispatchEvent(new CustomEvent("librarychange", { detail: "spring" }));
  });
  await page.waitForFunction(() =>
    document.querySelector(".title .go").textContent.includes("Resume"),
  );
  checks.restart = await inMore(() => restart.isVisible());
  await page.evaluate(() => {
    window.movieResume = 0;
    window.movieFinished = true;
    dispatchEvent(new CustomEvent("librarychange", { detail: "spring" }));
  });
  await page.waitForFunction(
    () => !document.querySelector(".title .go").textContent.includes("Resume"),
  );
  checks.finished = await inMore(
    async () =>
      (await watched.getAttribute("aria-pressed")) === "true" && !(await restart.isVisible()),
  );
  await inMore(() => watched.click());
  checks.unwatch = await page.evaluate(() => window.lastWatched?.on === false);

  await home();
  await click(".lead .go");
  await page.waitForSelector("#skip button");
  await click('[aria-label="Lock controls"]');
  await page.evaluate(() => {
    const video = document.querySelector("#video");
    Object.defineProperty(video, "currentTime", { get: () => 14 });
    document.querySelector(".transport").classList.add("asleep");
  });
  await page.waitForSelector("#screen.covered-video");
  const unlock = page.getByRole("button", { name: "Unlock controls" });
  const close = page.getByRole("button", { name: "Close player" });
  checks.stall = (await unlock.isVisible()) && (await close.isVisible());
  if (checks.stall) {
    await unlock.click();
    await close.click();
    await page.waitForSelector("#player", { state: "hidden" });
  }
  console.log("recovery and history", checks);
  assert.ok(Object.values(checks).every(Boolean));
}

// These are browser and fixture timings. The mock host has no real disk or network.
async function measureStart(page, width) {
  for (const launch of ["empty", "cached"]) {
    await page.goto("https://kunai.invalid/", { waitUntil: "domcontentloaded" });
    const play = page.locator(".lead .go");
    await play.waitFor({ state: "visible" });
    await play.evaluate((button) => {
      performance.mark("home-visible");
      button.addEventListener(
        "click",
        () => {
          performance.mark("tap-play");
          document
            .querySelector("#video")
            .requestVideoFrameCallback(() => performance.mark("first-frame"));
        },
        { capture: true, once: true },
      );
    });
    await play.click();
    await page.waitForFunction(() => performance.getEntriesByName("first-frame").length > 0);
    const timing = await page.evaluate(() => {
      const time = (name) => Math.round(performance.getEntriesByName(name)[0].startTime);
      return {
        filesAndSqliteMs: time("files"),
        runtimeReadyMs: time("kunai"),
        homeVisibleMs: time("home-visible"),
        tapToRequestMs: time("fixture-play") - time("tap-play"),
        tapToFirstFrameMs: time("first-frame") - time("tap-play"),
      };
    });
    console.log(width, launch, "offline Home and video", timing);
    assert.ok(await page.evaluate(() => Boolean(localStorage.getItem("kunai-home"))));
  }
}

async function main() {
  const html = readFileSync(join(__dirname, "../../dist/page.html"));
  const dir = mkdtempSync(join(tmpdir(), "kunai-clip-"));
  let clip;
  try {
    const file = join(dir, "clip.mp4");
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=navy:s=320x180:r=8:d=60",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=44100:cl=stereo:d=60",
      "-map",
      "0:v",
      "-map",
      "1:a",
      "-map",
      "1:a",
      "-metadata:s:a:0",
      "language=hin",
      "-metadata:s:a:1",
      "language=jpn",
      "-c:a",
      "aac",
      "-c:v",
      "libx264",
      "-threads",
      "1",
      "-g",
      "8",
      "-movflags",
      "faststart",
      file,
    ]);
    clip = readFileSync(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER,
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  try {
    await require("./persistence.cjs")(browser, html, clip);
    await require("./tv-remote.cjs")(browser, html, clip);
    await require("./page-state.cjs")(browser, html);
    for (const [width, height] of [
      [390, 844],
      [430, 932],
    ]) {
      const page = await browser.newPage({
        viewport: { width, height },
        isMobile: true,
        hasTouch: true,
        reducedMotion: "reduce",
      });
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript({ path: join(__dirname, "fixture.js") });
      await page.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.href === "https://player.invalid/frame")
          return route.fulfill({ contentType: "text/html", body: "<body>Offline fixture</body>" });
        if (url.origin !== "https://kunai.invalid") return route.abort();
        if (url.pathname === "/")
          return route.fulfill({ body: html, contentType: "text/html; charset=utf-8" });
        if (url.pathname === "/test.mp4") {
          const start = Number(route.request().headers().range?.match(/\d+/)?.[0] || 0);
          return route.fulfill({
            body: clip.subarray(start),
            contentType: "video/mp4",
            status: 206,
            headers: {
              "accept-ranges": "bytes",
              "content-range": "bytes " + start + "-" + (clip.length - 1) + "/" + clip.length,
            },
          });
        }
        return route.abort();
      });
      await measureStart(page, width);
      if (width === 390) await require("./stalled.cjs")(page);
      if (width === 390) await require("./player.cjs")(page);
      if (width === 390) await require("./subtitles.cjs")(page);
      await recoveryChecks(page);
      await exercise(page, width, height);
      await regressions(page, clip, width, height);
      await transitions(page, width);
      await playerEdges(page, width, height);
      if (width === 390) await compactPhone(page);
      else await withoutHistory(page);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
