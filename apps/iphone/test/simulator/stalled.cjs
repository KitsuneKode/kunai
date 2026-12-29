// Replay WebKit's double "playing" at 0.8 seconds, then a suspended page.
// Advance wall time without running a single timer or waiting for the network.
const assert = require("node:assert/strict");

module.exports = async function stalled(page) {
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
