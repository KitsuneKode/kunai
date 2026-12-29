// Run the built app with real SQLite and routes. Only the Scriptable API is simulated.
const assert = require("node:assert/strict");

module.exports = async function persistence(browser, html, clip) {
  const disk = new Map();
  let refuse = false;
  async function open() {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.route("**/*", (route) =>
      route.request().url() === "https://kunai.invalid/"
        ? route.fulfill({ contentType: "text/html", body: html })
        : route.abort(),
    );
    await page.exposeFunction("host", (raw) => {
      const { read, write, data, fetch } = JSON.parse(raw);
      if (read) return [disk.has(read) ? 200 : 404, disk.get(read) ?? ""];
      if (write) {
        if (refuse && write === "library.sqlite") return [507, ""];
        disk.set(write, data);
        return [200, ""];
      }
      if (fetch) {
        const movie = {
          id: 27205,
          title: "Test Feature",
          media_type: "movie",
          release_date: "2010-07-16",
          overview: "Fixture",
          vote_average: 8,
        };
        const answer = new URL(fetch.url).pathname.includes("/search/")
          ? { page: 1, results: [movie], total_pages: 1, total_results: 1 }
          : {};
        return [
          200,
          Buffer.from(JSON.stringify(answer)).toString("base64"),
          { "content-type": "application/json" },
          fetch.url,
        ];
      }
      return [200, ""];
    });
    await page.addInitScript(() => {
      const timer = setInterval(() => {
        if (!window.kunai) return;
        clearInterval(timer);
        function listen() {
          window.kunai.next((raw) => {
            const { id, here } = JSON.parse(raw);
            queueMicrotask(listen);
            if (!here)
              window
                .host(raw)
                .then(([status, data, headers, url]) =>
                  window.kunai.reply(id, status, data, headers || {}, url || ""),
                );
          });
        }
        listen();
      }, 10);
    });
    await page.goto("https://kunai.invalid/");
    await page.waitForFunction(() => performance.getEntriesByName("kunai", "mark").length > 0);
    return page;
  }
  async function ask(page, route, payload) {
    return page.evaluate(
      async ({ path, body }) => {
        const reply = await fetch(
          "/api/" + path,
          body
            ? {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(body),
              }
            : {},
        );
        return reply.json();
      },
      { path: route, body: payload },
    );
  }
  const page = await open();
  const search = await ask(page, "search?q=Test%20Feature&lane=screen");
  const { key } = search.cards[0];
  refuse = true;
  assert.match((await ask(page, "save", { key, on: true })).error, /save to Scriptable/);
  refuse = false;
  assert.equal((await ask(page, "save", { key, on: true })).done, true);
  assert.ok(disk.has("library.sqlite"));
  assert.equal((await ask(page, "not-interested", { key, hidden: true })).hidden, true);
  assert.ok(disk.has("hidden-titles.json"));
  await ask(page, "not-interested", { key, hidden: false });
  // Use progress reports without navigating to any external player.
  const { session } = await ask(page, "elsewhere", { key });
  assert.ok(session);
  const state = { session, duration: 3000 };
  const beforeProgress = disk.get("library.sqlite");
  await ask(page, "progress", { ...state, position: 0, state: "playing", order: 1 });
  await ask(page, "progress", { ...state, position: 900, state: "playing", order: 2 });
  assert.ok(disk.get("library.sqlite") !== beforeProgress, "progress committed before crash");
  await page.close();
  const reopened = await open();
  const shelf = await ask(reopened, "shelf");
  assert.equal(shelf.saved[0]?.title, "Test Feature");
  assert.equal(shelf.watched[0]?.title, "Test Feature");
  assert.ok(Math.abs(shelf.watched[0].progress - 0.3) < 0.001);
  const local = await ask(reopened, "local-home");
  assert.equal(local.rows[0].label, "Continue watching");
  const hlsReady = await reopened.evaluate(async () => {
    const { default: Hls, FetchLoader } = await window.KunaiInside.player();
    const player = new Hls({ loader: FetchLoader, enableWorker: false });
    player.destroy();
    return typeof FetchLoader === "function";
  });
  assert.ok(hlsReady);
  const switched = await reopened.evaluate(async (encoded) => {
    const bytes = Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
    const fetch = window.fetch;
    window.fetch = (url, init) => {
      if (url !== "/dual.mp4") return fetch(url, init);
      const [from, to] = init.headers.range.slice(6).split("-").map(Number);
      return Promise.resolve(
        new Response(bytes.slice(from, to + 1), {
          status: 206,
          headers: { "content-range": "bytes " + from + "-" + to + "/" + bytes.length },
        }),
      );
    };
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    document.body.append(video);
    let menu;
    let faults = 0;
    const release = await window.KunaiInside.playFile(
      video,
      "/dual.mp4",
      12,
      () => faults++,
      new AbortController().signal,
      (value) => (menu = value),
      "original",
    );
    try {
      const play = () =>
        Promise.race([
          video.play(),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("No decoded video after audio selection")), 5000),
          ),
        ]);
      await play();
      video.pause();
      const was = video.currentTime;
      const initial = menu.selected;
      const back = await Promise.all([menu.choose(0), menu.choose(1)]);
      const original = menu.selected;
      const again = await Promise.all([menu.choose(0), menu.choose(0)]);
      await play();
      return {
        initial,
        faults,
        back,
        original,
        again,
        selected: menu.selected,
        languages: menu.tracks.map((t) => t.language),
        before: was,
        after: video.currentTime,
      };
    } finally {
      release();
      window.fetch = fetch;
      video.remove();
    }
  }, clip.toString("base64"));
  assert.ok(
    switched.faults === 0 &&
      switched.initial === 1 &&
      switched.original === 1 &&
      switched.selected === 0 &&
      switched.before >= 11 &&
      Math.abs(switched.after - switched.before) < 1,
    JSON.stringify(switched),
  );
  assert.deepEqual(switched.back, [false, true]);
  assert.deepEqual(switched.again, [false, true]);
  assert.deepEqual(switched.languages, ["hin", "jpn"]);
  console.log("Dual-track MP4 switched to Hindi and resumed at the same second");
  await reopened.close();
  console.log(
    "Scriptable write failure, retry, My list, history and resume survive an immediate page restart",
  );
};
