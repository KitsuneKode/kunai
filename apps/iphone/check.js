// Kunai's one-minute check for iPhone, run inside the free app Scriptable.
// oxlint-disable promise/always-return, eslint/no-unmodified-loop-condition -- Scriptable closes the page, not this loop
// It sends nothing about you: it asks an echo service what headers arrive,
// plays Blender's open film Big Buck Bunny, and copies the result for you to paste.

const FILM = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8";
const ECHO = "https://httpbingo.org/headers";
const PLAYER = "https://cdn.jsdelivr.net/npm/hls.js@1.7.5/dist/hls.min.js";

const page = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>
  :root { color-scheme: dark }
  body { margin: 0; padding: max(20px, env(safe-area-inset-top)) 20px 40px; background: #0b0b0a; color: #f3f1ec; font: 17px/1.45 -apple-system, system-ui, sans-serif }
  h1 { font-size: 26px; margin: 8px 0 4px } p { color: #a9a69f; margin: 0 0 18px }
  video { width: 100%; aspect-ratio: 16/9; background: #000; border-radius: 12px }
  button { font: 600 17px -apple-system, sans-serif; border: 0; border-radius: 12px; padding: 14px 20px; margin: 16px 8px 0 0; background: #ff8fab; color: #26060f }
  button.quiet { background: #22211f; color: #f3f1ec } button:disabled { opacity: .4 }
  pre { white-space: pre-wrap; font: 13px/1.5 ui-monospace, monospace; background: #161614; border-radius: 12px; padding: 14px; margin-top: 18px }
</style>
<h1>Kunai check</h1><p>Tap Play when it is ready, watch ten seconds, then tap Copy result.</p>
<video id="v" playsinline controls></video>
<button id="play" disabled>Play</button><button id="copy" class="quiet">Copy result</button>
<pre id="out"></pre>`;

// Runs in the page. The page asks, Scriptable answers.
const inPage = `
(() => {
  const waiting = new Map(), queue = []; let id = 0, taker = null;
  const give = () => { if (taker && queue.length) { const take = taker; taker = null; take(queue.shift()); } };
  const facts = {};
  window.kunai = {
    ask(what) { return new Promise((done, failed) => { waiting.set(++id, { done, failed }); queue.push({ id, ...what }); give(); }); },
    next(take) { taker = take; give(); },
    async reply(id, status, base64, headers, url) {
      const asked = waiting.get(id); waiting.delete(id); if (!asked) return;
      if (!status) return asked.failed(new Error(headers));
      const text = atob(base64), bytes = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
      asked.done({ status, bytes, headers, url });
    },
    fact(name, value) { facts[name] = value; document.getElementById("out").textContent = Object.entries(facts).map(([k, v]) => k + ": " + v).join("\\n"); },
    result: () => document.getElementById("out").textContent,
  };
  const Media = window.ManagedMediaSource || window.MediaSource;
  const yes = (value) => (value ? "yes" : "no");
  kunai.fact("page", navigator.userAgent.replace(/Mozilla.5.0 /, ""));
  kunai.fact("safe page", yes(window.isSecureContext));
  kunai.fact("page crypto", yes(window.crypto && crypto.subtle));
  kunai.fact("webassembly", yes(typeof WebAssembly === "object"));
  kunai.fact("media source", window.ManagedMediaSource ? "managed" : window.MediaSource ? "plain" : "none");
  kunai.fact("h264, hevc, av1", ["avc1.640028", "hvc1.1.6.L120.90", "av01.0.08M.08"].map((c) => yes(Media && Media.isTypeSupported('video/mp4; codecs="' + c + '"'))).join(", "));
  const v = document.getElementById("v");
  kunai.fact("small window", yes(document.pictureInPictureEnabled || (v.webkitSupportsPresentationMode && v.webkitSupportsPresentationMode("picture-in-picture"))));
  try { history.pushState({ check: 1 }, ""); addEventListener("popstate", () => kunai.fact("back", "yes"), { once: true }); kunai.fact("back", "no answer"); history.back(); } catch (e) { kunai.fact("back", e.name); }
  let bytes = 0, spent = 0;
  // Every byte of the film goes through Scriptable, the way a source that wants its own headers needs it.
  class Loader {
    constructor() { this.stats = { aborted: false, loaded: 0, retry: 0, total: 0, chunkCount: 0, bwEstimate: 0, loading: { start: 0, first: 0, end: 0 }, parsing: { start: 0, end: 0 }, buffering: { start: 0, first: 0, end: 0 } }; }
    load(context, config, callbacks) {
      this.context = context; this.callbacks = callbacks; const s = this.stats; s.loading.start = performance.now();
      const headers = context.rangeEnd ? { Range: "bytes=" + context.rangeStart + "-" + (context.rangeEnd - 1) } : {};
      kunai.ask({ url: context.url, headers }).then(({ status, bytes: body, url }) => {
        if (s.aborted) return; s.loading.first = s.loading.end = performance.now(); s.loaded = s.total = body.length;
        if (body.length > 200000) { bytes += body.length; spent += s.loading.end - s.loading.start; kunai.fact("through the bridge", (bytes / 1e6).toFixed(1) + " MB at " + (bytes / 1000 / spent).toFixed(1) + " MB/s"); }
        if (status >= 400) return callbacks.onError({ code: status, text: "" }, context, null, s);
        const data = context.responseType === "arraybuffer" ? body.buffer : new TextDecoder().decode(body);
        callbacks.onSuccess({ url: url || context.url, data, code: status }, s, context, null);
      }, (error) => { if (!s.aborted) callbacks.onError({ code: 0, text: String(error) }, context, null, s); });
    }
    abort() { this.stats.aborted = true; } destroy() { this.abort(); this.callbacks = null; }
  }
  let tapped = 0, moved = 0;
  v.addEventListener("error", () => kunai.fact("film", "error " + v.error.code + " " + v.error.message));
  v.addEventListener("timeupdate", () => {
    if (!moved && v.currentTime > 0.2) { moved = performance.now(); kunai.fact("first picture after", ((moved - tapped) / 1000).toFixed(1) + " s"); }
    if (moved) kunai.fact("film", v.currentTime.toFixed(0) + " s, " + v.videoWidth + "x" + v.videoHeight + ", " + (v.webkitDisplayingFullscreen ? "full screen" : "in the page"));
  });
  kunai.start = (film) => {
    if (!window.Hls || !Hls.isSupported()) return kunai.fact("player", "not supported");
    v.disableRemotePlayback = true;
    const hls = new Hls({ loader: Loader, enableWorker: false, maxBufferLength: 20, maxBufferSize: 20e6, abrEwmaDefaultEstimate: 4e6 });
    hls.on(Hls.Events.ERROR, (_, e) => { if (e.fatal) kunai.fact("player", e.type + " " + e.details); });
    hls.on(Hls.Events.MANIFEST_PARSED, () => { kunai.fact("player", "ready"); document.getElementById("play").disabled = false; });
    hls.attachMedia(v); hls.loadSource(film);
  };
  document.getElementById("play").onclick = () => { tapped = performance.now(); v.play().catch((e) => kunai.fact("play", e.name)); };
  document.getElementById("copy").onclick = () => kunai.ask({ copy: kunai.result() });
})(); 0`;

const view = new WebView();
let open = true;

const answer = async (asked) => {
  if (asked.copy !== undefined) {
    Pasteboard.copy(asked.copy);
    return view.evaluateJavaScript(
      `kunai.reply(${asked.id}, 200, "", {}, ""); document.getElementById("copy").textContent = "Copied"; 0`,
    );
  }
  try {
    const request = new Request(asked.url);
    request.headers = asked.headers ?? {};
    request.timeoutInterval = 30;
    const data = await request.load();
    const { statusCode, headers, url } = request.response;
    await view.evaluateJavaScript(
      `kunai.reply(${asked.id}, ${statusCode}, "${data.toBase64String()}", ${JSON.stringify(headers ?? {})}, ${JSON.stringify(url ?? asked.url)}); 0`,
    );
  } catch (error) {
    await view.evaluateJavaScript(
      `kunai.reply(${asked.id}, 0, "", ${JSON.stringify(String(error))}); 0`,
    );
  }
};

const fact = (name, value) =>
  view.evaluateJavaScript(
    `kunai.fact(${JSON.stringify(name)}, ${JSON.stringify(String(value))}); 0`,
  );

await view.loadHTML(page, "https://kunai.kitsunekode.in/");
await view.evaluateJavaScript(inPage);
const closed = view.present(true).then(() => {
  open = false;
});
await fact("phone", `${Device.model()} on ${Device.systemName()} ${Device.systemVersion()}`);

const pump = (async () => {
  while (open) {
    const asked = await view.evaluateJavaScript("kunai.next(completion)", true);
    if (asked) void answer(asked);
  }
})();

const echo = new Request(ECHO);
echo.headers = {
  Referer: "https://source.example/",
  Origin: "https://source.example",
  "User-Agent": "KunaiCheck/1",
};
const heard = await echo.loadJSON().then(
  (said) => said.headers,
  (error) => ({ error: [String(error)] }),
);
const kept = (name, value) => ((heard[name] ?? [])[0] === value ? "yes" : "no");
await fact(
  "own referer, origin, agent",
  heard.error?.[0] ??
    [
      kept("Referer", "https://source.example/"),
      kept("Origin", "https://source.example"),
      kept("User-Agent", "KunaiCheck/1"),
    ].join(", "),
);

const player = new Request(PLAYER);
await view.evaluateJavaScript(`${await player.loadString()}\n;0`);
await view.evaluateJavaScript(`kunai.start(${JSON.stringify(FILM)}); 0`);
await Promise.race([closed, pump]);
Script.complete();
