const assert = require("node:assert/strict");

module.exports = async function subtitles(page) {
  await page.goto("https://kunai.invalid/");
  await page.waitForSelector(".lead .go");
  await page.evaluate(() => {
    const original = window.fetch;
    window.searches = [];
    window.finish = [];
    window.languages = [];
    window.accepted = [];
    Object.defineProperty(window, "fetch", {
      configurable: true,
      value: async (url, options) => {
        if (url === "/api/settings" && options?.body)
          window.accepted.push(JSON.parse(options.body));
        if (url.startsWith("/api/subtitles?")) {
          const query = new URL(url, location.href).searchParams;
          const session = query.get("session");
          window.searches.push(query.get("more"));
          window.languages.push(query.get("language"));
          const entry = { src: "/s/" + session + "/99", label: "Hindi", language: "hi" };
          // Deliberately ignore cancellation to test the session guard.
          return new Promise((resolve) =>
            window.finish.push((found = true, extra = {}) =>
              resolve(Response.json({ subtitles: found ? [entry] : [], ...extra })),
            ),
          );
        }
        if (url.startsWith("/s/"))
          return new Response("WEBVTT\n\n00:00:00.000 --> 00:00:55.000\nHello\n", {
            headers: { "content-type": "text/vtt" },
          });
        return original(url, options);
      },
    });
  });
  await page.click('.strip .card[data-kind="series"]');
  await page.waitForSelector("#episodes .episode-play");
  assert.deepEqual(await page.evaluate(() => window.searches), [null]);
  await page.click(".options-button");
  const find = page.getByRole("button", { name: "Find subtitles" });
  await find.click();
  await page.getByText("Looking for subtitles…").waitFor();
  await page.evaluate(() => window.finish[1]());
  const picker = page.getByRole("combobox", { name: "Subtitles", exact: true });
  await picker.waitFor();
  await page.waitForFunction(
    () => document.querySelector("video").textTracks[0]?.cues?.length === 1,
  );
  assert.equal(await picker.inputValue(), "0");
  await find.click();
  await picker.selectOption("-1");
  await page.evaluate(() => {
    window.finish[0]();
    window.finish[2]();
  });
  await page.waitForFunction(() => !document.querySelector(".find-subtitles").disabled);
  assert.equal(await picker.inputValue(), "-1");
  assert.deepEqual(
    await page.evaluate(() => [...document.querySelector("video").textTracks].map((t) => t.mode)),
    ["disabled"],
  );
  await find.click();
  await page.evaluate(() => window.finish[3](false));
  await page.getByText("No subtitles found in this language.").waitFor();
  assert.deepEqual(await page.evaluate(() => window.searches), [null, "1", "1", "1"]);
  await find.click();
  await page.keyboard.press("Escape");
  await page.click('#playing [data-focus-key="play:after"]');
  await page.waitForFunction(() => window.searches.length === 6);
  await page.evaluate(() => window.finish[4]());
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await page.locator("video track").count(), 0);
  await page.evaluate(() => window.finish[5]());
  await page.waitForFunction(
    () => document.querySelector("video").textTracks[0]?.mode === "showing",
  );
  await page.click(".options-button");
  await find.click();
  await page.evaluate(() => window.finish[6](false, { needsLanguage: true }));
  const language = page.getByRole("combobox", { name: "Subtitle language", exact: true });
  await language.selectOption("hi");
  await page.waitForFunction(() => window.languages[7] === "hi");
  await page.evaluate(() => window.finish[7](false, { message: "Try this title again later." }));
  await page.getByText("Try this title again later.", { exact: true }).waitFor();
  await find.click();
  await page.evaluate(() => window.finish[8](true, { offerAutomatic: true }));
  const accept = page.getByRole("button", { name: "Always search", exact: true });
  await accept.waitFor();
  assert.deepEqual(await page.evaluate(() => window.accepted), []);
  await accept.click();
  await page.getByText("Automatic subtitle search is on.").waitFor();
  assert.deepEqual(await page.evaluate(() => window.accepted), [{ subtitleAddon: true }]);
  await find.click();
  await page.evaluate(() => window.finish[9](true, { offerAutomatic: true }));
  await page.waitForFunction(() => !document.querySelector(".find-subtitles").disabled);
  assert.equal(await accept.count(), 0);
  console.log("Language request, server message, one opt-in offer and consent-only save passed");
  console.log(
    "Automatic and manual subtitles, actual cues, no duplicates, Off wins, obsolete session ignored",
  );
};
