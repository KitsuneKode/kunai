// Replay WebKit's double "playing" at 0.8 seconds, then a suspended page.
// Advance wall time without running a single timer or waiting for the network.
const assert = require("node:assert/strict");

module.exports = async function stalled(page) {
  await startup(page);
  for (const kind of ["stopped", "silent", "seek"]) {
    await page.goto("https://kunai.invalid/");
    await page.waitForSelector(".lead .go");
    await page.evaluate(() => {
      const video = document.querySelector("#video");
      Object.defineProperties(video, {
        src: { writable: true, value: "" },
        readyState: { value: 3 },
        currentTime: { writable: true, value: 0.8 },
        paused: { value: false },
      });
      video.play = () => {
        window.attempted = true;
        return new Promise(() => {});
      };
    });
    await page.click(".lead .go");
    await page.waitForFunction(() => window.attempted);
    const result = await page.evaluate(async (scenario) => {
      const video = document.querySelector("#video");
      const advance = (ms) => {
        const later = Date.now() + ms;
        Date.now = () => later;
        document.dispatchEvent(new Event("visibilitychange"));
      };
      if (scenario !== "silent") {
        video.dispatchEvent(new Event("playing"));
        video.dispatchEvent(new Event("playing"));
        if (scenario === "seek") {
          video.currentTime = 600;
          video.dispatchEvent(new Event("seeking"));
        }
        advance(4000);
      }
      window.waiting = true;
      advance(scenario === "seek" ? 5000 : 357000);
      await new Promise(requestAnimationFrame);
      const failed = !!document.querySelector("#playing [role=alert]");
      const switched = window.plays[1];
      advance(31000);
      return { failed, switched, ended: !!document.querySelector("#playing [role=alert]") };
    }, kind);
    if (kind === "seek") {
      assert.equal(
        result.switched?.start,
        600,
        "a stuck seek changes source at the requested time",
      );
      assert.ok(result.switched?.failed, "the stalled source is excluded");
    } else assert.ok(result.failed, kind + " must time out immediately on return");
    assert.ok(result.ended, "the replacement lookup must also end");
  }
  console.log("Frozen picture, silent source and stalled seek have wall-clock limits");
};

// Advance only the startup timers. The fixture needs the browser's real
// performance marks and animation frames for the rest of the page.
async function startup(page) {
  for (const metadata of [false, true]) {
    await page.goto("https://kunai.invalid/");
    await page.waitForSelector(".lead .go");
    await page.evaluate((ready) => {
      const video = document.querySelector("#video");
      Object.defineProperties(video, {
        src: { writable: true, value: "" },
        readyState: { value: ready ? 1 : 0 },
      });
      const schedule = window.setTimeout;
      const cancel = window.clearTimeout;
      const timers = new Map();
      let now = 0;
      let next = -1;
      window.setTimeout = (fn, ms, ...args) => {
        if (ms < 3000 || !ms) return schedule(fn, ms, ...args);
        const id = next--;
        timers.set(id, { at: now + ms, fn });
        return id;
      };
      window.clearTimeout = (id) => timers.delete(id) || cancel(id);
      window.advance = (ms) => {
        now += ms;
        for (const [id, timer] of timers) {
          if (timer.at > now) continue;
          timers.delete(id);
          timer.fn();
        }
      };
      video.play = () => {
        window.attempted = true;
        return new Promise(() => {});
      };
    }, metadata);
    await page.click(".lead .go");
    await page.waitForFunction(() => window.attempted);
    const advance = (ms) => page.evaluate((delta) => window.advance(delta), ms);
    const attempts = () => page.evaluate(() => window.plays.length);
    await advance(4999);
    assert.equal(await attempts(), 1);
    await advance(1);
    assert.equal(await attempts(), metadata ? 1 : 2, "only silence triggers early fallback");
    if (metadata) {
      await advance(3000);
      assert.equal(await attempts(), 2, "metadata keeps the full startup window");
    }
    const replacement = await page.evaluate(() => window.plays[1]);
    assert.ok(replacement.failed, "exclude the stalled stream");
    assert.equal(replacement.start, 12, "keep the resume position");
    await advance(5000);
    assert.equal(await attempts(), 2, "give the replacement its full window");
  }
  console.log("Direct startup passed for silence, metadata and replacement");
}
