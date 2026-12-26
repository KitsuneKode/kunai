/** Personal media stays in this web view. Never send a local file or a private URL
 * to the paired computer, add it to history or load code from an add-on. */
import { sheet } from "./layers.js";
import { h, icon } from "./parts.js";
import { app, inside, openOutside } from "./talk.js";

/** @param {string} name @param {string} url @param {()=>void} [release] */
function watch(name, url, release) {
  const video = h("video", { controls: true, playsinline: true, src: url });
  const error = h("p", { role: "alert", class: "bad" });
  const run = () =>
    void video.play().catch(() => {
      error.textContent = "Couldn’t start this video. Try Play or choose an MP4 file.";
    });
  video.addEventListener("playing", () => (error.textContent = ""));
  video.addEventListener(
    "error",
    () => (error.textContent = "This video won’t open here. Choose another MP4 or check the link."),
  );
  sheet(name, h("div", { class: "source" }, video, error), () => {
    video.pause();
    video.removeAttribute("src");
    video.load();
    release?.();
  });
  run();
}

function files() {
  const input = h("input", { type: "file", accept: "video/*", "aria-label": "Choose video" });
  const error = h("p", { role: "alert", class: "bad" });
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) return;
    input.value = "";
    if (!file.type.startsWith("video/")) {
      error.textContent = "Choose a video file.";
      return;
    }
    const url = URL.createObjectURL(file);
    watch(file.name, url, () => URL.revokeObjectURL(url));
  });
  sheet(
    "Files & downloads",
    h(
      "div",
      { class: "source" },
      h("p", {}, "Open a video from Files or Downloads. It stays on this device."),
      input,
      error,
    ),
  );
}

function youtube() {
  const input = h("input", {
    type: "search",
    placeholder: "Title or YouTube link",
    "aria-label": "Search YouTube",
    required: true,
    enterkeyhint: "search",
  });
  sheet(
    "YouTube",
    h(
      "form",
      {
        class: "source",
        submit: (e) => {
          e.preventDefault();
          const text = input.value.trim();
          if (!text) return;
          let target = "https://www.youtube.com/results?search_query=" + encodeURIComponent(text);
          try {
            const url = new URL(text);
            if (
              ["www.youtube.com", "youtube.com", "m.youtube.com", "youtu.be"].includes(url.hostname)
            ) {
              const id =
                url.hostname === "youtu.be" ? url.pathname.slice(1) : url.searchParams.get("v");
              if (id) target = "https://www.youtube.com/watch?v=" + encodeURIComponent(id);
              else target = "https://www.youtube.com" + url.pathname + url.search;
            }
          } catch {
            /* A search term. */
          }
          if (app) location.assign(target);
          else openOutside(target);
        },
      },
      h("p", {}, "Search or open a video in YouTube. Playback and history stay there."),
      input,
      h("button", { class: "go" }, "Open YouTube"),
    ),
  );
  input.focus();
}

function server() {
  const input = h("input", {
    type: "url",
    placeholder: "https://",
    "aria-label": "Direct video link",
    autocomplete: "off",
    required: true,
  });
  const error = h("p", { role: "alert", class: "bad" });
  sheet(
    "Media server",
    h(
      "form",
      {
        class: "source",
        submit: (e) => {
          e.preventDefault();
          let url;
          try {
            url = new URL(input.value);
          } catch {
            /* Invalid URL. */
          }
          if (!url || url.protocol !== "https:" || url.username || url.password) {
            error.textContent = "Use an HTTPS video link without a username or password.";
            return;
          }
          error.textContent = "";
          if (inside) watch(url.hostname, url.href);
          else if (app) location.assign(url.href);
          else openOutside(url.href);
        },
      },
      h(
        "p",
        {},
        "Paste a direct video link from your server or add-on. No sign-in or plug-in code is needed.",
      ),
      input,
      error,
      h("button", { class: "go" }, inside ? "Play video" : "Open in browser"),
    ),
  );
  input.focus();
}

export function sources() {
  sheet(
    "Watch from",
    h(
      "div",
      { class: "source" },
      h("button", { class: "quiet", click: youtube }, icon("play"), "YouTube"),
      !app && h("button", { class: "quiet", click: files }, icon("folder"), "Files & downloads"),
      h("button", { class: "quiet", click: server }, icon("server"), "Media server or add-on"),
    ),
  );
}
