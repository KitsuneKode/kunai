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
  await input.fill("Sintel");
  await page.waitForSelector(".found .card");
  await tab("list");
  await tab("search");
  assert.equal(await input.inputValue(), "Sintel");
  await click(".found .card");
  await click(".episode-link button");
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
  await page.setViewportSize({ width: height, height: width });
  await until(() => innerWidth > innerHeight);
  const close = await page.locator('[aria-label="Close player"]').boundingBox();
  assert.ok(close && close.y >= 0 && close.y + close.height <= width);
  await click('.tools [aria-label="Playback options"]');
  assert.equal(await active().getAttribute("aria-label"), "Playback options");
  await page.keyboard.press("Escape");
  await until(() => !document.querySelector("#player").inert);
  await page.setViewportSize({ width, height });
  await back("Episodes");
  assert.equal(await page.locator('[data-season="2"][aria-pressed=true]').count(), 1);
  await click(".panel .episode-play");
  await until(() => document.querySelector("#video").currentTime > 33);
  assert.ok(await page.evaluate(() => document.querySelector("#video").currentTime < 36));
  assert.equal(await page.evaluate(() => window.plays.at(-1).source), "Studio");
  await back("Episodes");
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
      "-an",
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
      await exercise(page, width, height);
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
