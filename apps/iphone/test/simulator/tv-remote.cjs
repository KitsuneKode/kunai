// Proves TV remote player navigation (arrows, Enter, Escape only) in real Chromium.
const assert = require("node:assert/strict");
const { join } = require("node:path");

async function setupPage(browser, html, clip) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript({ path: join(__dirname, "fixture.js") });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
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
  await page.goto("https://kunai.invalid/");
  await page.waitForSelector(".lead .go");
  return { page, errors };
}

/**
 * Walks with arrow keys only toward a visible target matching `selector`.
 * Picks the arrow direction pointing from the focused control to the target center.
 */
async function arrowTo(page, selector, maxSteps = 24) {
  for (let step = 0; step < maxSteps; step += 1) {
    const state = await page.evaluate((sel) => {
      const target = document.querySelector(sel);
      if (!(target instanceof HTMLElement)) return { status: "missing" };
      const active = document.activeElement;
      if (active === target || (active instanceof HTMLElement && target.contains(active))) {
        return { status: "reached" };
      }
      if (!(active instanceof HTMLElement) || active === document.body) {
        return { status: "move", key: "ArrowDown" };
      }
      const tr = target.getBoundingClientRect();
      const ar = active.getBoundingClientRect();
      const dx = tr.left + tr.width / 2 - (ar.left + ar.width / 2);
      const dy = tr.top + tr.height / 2 - (ar.top + ar.height / 2);
      const key =
        Math.abs(dy) >= Math.abs(dx)
          ? dy >= 0
            ? "ArrowDown"
            : "ArrowUp"
          : dx >= 0
            ? "ArrowRight"
            : "ArrowLeft";
      return {
        status: "move",
        key,
        active: active.tagName + ":" + (active.textContent || "").trim(),
      };
    }, selector);
    if (state.status === "reached") return;
    if (state.status === "missing") throw new Error("Target not found: " + selector);
    const before = await page.evaluate(() => document.activeElement);
    await page.keyboard.press(state.key);
    const same = await page.evaluate((prev) => document.activeElement === prev, before);
    if (same) {
      // Try the perpendicular axis if the primary axis had no closer stop.
      const alt = await page.evaluate((sel) => {
        const target = document.querySelector(sel);
        const active = document.activeElement;
        if (!(target instanceof HTMLElement) || !(active instanceof HTMLElement))
          return "ArrowDown";
        const tr = target.getBoundingClientRect();
        const ar = active.getBoundingClientRect();
        const dx = tr.left + tr.width / 2 - (ar.left + ar.width / 2);
        const dy = tr.top + tr.height / 2 - (ar.top + ar.height / 2);
        return Math.abs(dy) >= Math.abs(dx)
          ? dx >= 0
            ? "ArrowRight"
            : "ArrowLeft"
          : dy >= 0
            ? "ArrowDown"
            : "ArrowUp";
      }, selector);
      await page.keyboard.press(alt);
    }
  }
  const actual = await page.evaluate(() => {
    const a = document.activeElement;
    return a
      ? `${a.tagName}.${a.className} (${(a.textContent || a.getAttribute("aria-label") || "").trim()})`
      : "none";
  });
  throw new Error(`Could not reach ${selector} with arrows alone; ended on ${actual}`);
}

module.exports = async function tvRemote(browser, html, clip) {
  const { page, errors } = await setupPage(browser, html, clip);
  try {
    // 1. Failure screen: Try again, Close, and Source details are reachable via arrows + Enter + Escape only.
    await page.evaluate(() => {
      window.noSource = true;
    });
    await arrowTo(page, ".lead .go");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#player [role=alert]");
    await page.waitForSelector("#playing .go");

    await arrowTo(
      page,
      '#playing .actions button:has-text("Close")'.replace(':has-text("Close")', ":last-child"),
    );
    assert.equal(
      await page.evaluate(() => document.activeElement?.textContent?.trim()),
      "Close",
      "Close button on failure screen must be reachable via arrows",
    );
    await arrowTo(page, "#playing summary");
    assert.equal(
      await page.evaluate(() => document.activeElement?.tagName),
      "SUMMARY",
      "Source details on failure screen must be reachable via arrows",
    );
    await arrowTo(page, "#playing .go");
    assert.equal(
      await page.evaluate(() => document.activeElement?.textContent?.trim()),
      "Try again",
      "Try again button on failure screen must be reachable via arrows",
    );
    assert.equal(
      await page.evaluate(() => document.getElementById("video").volume),
      1,
      "arrows on failure screen must never alter video volume",
    );

    // Retry with Enter once sources recover -> playback starts.
    await page.evaluate(() => {
      window.noSource = false;
    });
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.getElementById("video").currentTime > 12);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("player").hidden);

    // 2. Series playback: reach Skip intro, Playback options, and Episodes with arrows + Enter + Escape only.
    await arrowTo(page, '.strip .card[data-kind="series"]');
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.getElementById("video").currentTime > 12);
    await page.waitForSelector("#skip button");
    await page.waitForSelector("#episodes .episode-play");

    // Controls are showing -> reach Playback options, open it with Enter, dismiss with Escape.
    await arrowTo(page, "#playing .options-button");
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () =>
        document.querySelector('[role="dialog"]:not([inert])')?.getAttribute("aria-label") ===
        "Playback options",
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("player").inert);

    // Reach Episodes list with arrows only.
    await arrowTo(page, "#episodes .episode-play");
    assert.ok(
      await page.evaluate(() =>
        document.getElementById("episodes").contains(document.activeElement),
      ),
      "Episodes controls must be reachable via arrows",
    );

    // Reach Skip intro with arrows only and activate with Enter.
    await page.evaluate(() => {
      const v = document.getElementById("video");
      v.currentTime = 12;
    });
    await page.waitForSelector("#skip button");
    await arrowTo(page, "#skip button");
    assert.equal(
      await page.evaluate(() => document.activeElement?.textContent?.trim()),
      "Skip intro",
      "Skip intro button must be reachable via arrows",
    );
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.getElementById("video").currentTime >= 20.5);
    assert.equal(
      await page.evaluate(() => document.getElementById("video").volume),
      1,
      "navigating player controls with arrows must never alter video volume",
    );

    // 3. Controls showing with video focused: arrows move to controls instead of seeking.
    // A pause brings the controls back, and its event can come late on a slow machine.
    await page.evaluate(async () => {
      const video = document.getElementById("video");
      if (video.paused) return;
      const paused = new Promise((done) => video.addEventListener("pause", done, { once: true }));
      video.pause();
      await paused;
    });
    await page.evaluate(() => {
      const bar = document.querySelector("#player .transport");
      const video = document.getElementById("video");
      bar.classList.remove("asleep");
      video.currentTime = 25;
      video.focus();
    });
    await page.keyboard.press("ArrowRight");
    assert.ok(
      await page.evaluate(() => document.getElementById("video").currentTime < 27),
      "ArrowRight must not seek while controls are showing",
    );
    assert.notEqual(
      await page.evaluate(() => document.activeElement?.id),
      "video",
      "ArrowRight must move focus from video to a control when controls are showing",
    );

    // 4. Controls asleep with a button focused: arrows still navigate controls without seeking.
    await page.evaluate(() => {
      const bar = document.querySelector("#player .transport");
      const video = document.getElementById("video");
      bar.classList.add("asleep");
      video.currentTime = 25;
      document.querySelector("#playing .options-button").focus();
    });
    await page.keyboard.press("ArrowDown");
    assert.ok(
      await page.evaluate(() => document.getElementById("video").currentTime < 27),
      "arrows must not seek while a button is focused",
    );
    assert.ok(
      await page.evaluate(() =>
        document.getElementById("episodes").contains(document.activeElement),
      ),
      "ArrowDown from focused button moves into episodes even when transport is asleep",
    );

    // 5. Video alone has focus (controls asleep): Left/Right seek, Up/Down move to controls, keyboard +/- change volume.
    await page.evaluate(() => {
      const bar = document.querySelector("#player .transport");
      const video = document.getElementById("video");
      bar.classList.add("asleep");
      video.currentTime = 25;
      video.focus();
    });
    assert.equal(
      await page.evaluate(() => document.activeElement?.id),
      "video",
      "video must hold focus alone when controls are asleep",
    );
    await page.keyboard.press("ArrowRight");
    assert.ok(
      await page.evaluate(() => document.getElementById("video").currentTime >= 34),
      "ArrowRight seeks forward when video alone has focus",
    );
    await page.keyboard.press("ArrowLeft");
    assert.ok(
      await page.evaluate(() => document.getElementById("video").currentTime <= 27),
      "ArrowLeft seeks back when video alone has focus",
    );

    // Volume stays on keyboards (+/-).
    await page.keyboard.press("-");
    assert.equal(await page.evaluate(() => document.getElementById("video").volume), 0.9);
    await page.keyboard.press("+");
    assert.equal(await page.evaluate(() => document.getElementById("video").volume), 1);

    // ArrowDown from focused video leaves video for controls without changing volume.
    await page.keyboard.press("ArrowDown");
    assert.notEqual(
      await page.evaluate(() => document.activeElement?.id),
      "video",
      "ArrowDown from video must move focus to controls",
    );
    assert.equal(await page.evaluate(() => document.getElementById("video").volume), 1);

    // Escape closes player cleanly.
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("player").hidden);
    assert.deepEqual(errors, []);
    console.log("TV remote player navigation (arrows, Enter, Escape only) passed");
  } finally {
    await page.close();
  }
};
