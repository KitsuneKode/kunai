const assert = require("node:assert/strict");

// Use the actual picture, time bar and decoded clip. This is independent of
// platform fullscreen and of whether the host offers picture in picture.
module.exports = async function player(page) {
  await page.goto("https://kunai.invalid/");
  await page.waitForSelector(".lead .go");
  await page.evaluate(() => {
    window.longSeason = true;
    window.autoplay = true;
  });
  await page.click('.strip .card[data-kind="series"]');
  await page.waitForSelector("#episodes .episode-play");
  const geometry = await page.evaluate(() => {
    const video = document.querySelector("#video");
    video.pause();
    const picture = document.querySelector("#screen");
    const area = document.querySelector("#playing").parentElement;
    area.scrollTop = 350;
    const separate =
      area.scrollTop > 0 &&
      area.getBoundingClientRect().top >= picture.getBoundingClientRect().bottom;
    area.scrollTop = 0;
    return {
      separate,
      controls: document.querySelector(".timeline input").getBoundingClientRect().height >= 44,
      close: !!document.querySelector('#playing [data-focus-key="play:close"]'),
    };
  });
  assert.deepEqual(geometry, { separate: true, controls: true, close: false });
  const video = page.locator("#video");
  const start = await video.evaluate((v) => v.currentTime);
  await page.locator("#screen").dblclick({ position: { x: 28, y: 104 } });
  await page.waitForFunction(
    (at) => Math.abs(document.querySelector("#video").currentTime - at + 10) < 0.2,
    start,
  );
  await video.evaluate((v) => {
    v.currentTime = v.duration - 0.1;
    return v.play();
  });
  await page.getByRole("button", { name: "Cancel autoplay" }).click();
  assert.equal(await page.locator(".countdown").count(), 0);
  assert.equal(await page.evaluate(() => window.plays.length), 1);
  console.log(
    "Portrait scroll, 44px time bar, double tap, cancel autoplay and single stream passed",
  );
};
