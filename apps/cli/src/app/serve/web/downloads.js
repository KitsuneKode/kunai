/**
 * Offline downloads for Android only. Hidden on browsers and iPhone.
 *
 * @import { PhoneDownloadItem, PhoneDownloads } from "../phone-types"
 */

import { sheet } from "./layers.js";
import { h, message } from "./parts.js";
import { problem } from "./states.js";
import { app, ask } from "./talk.js";

/** True only inside the Android app where downloads work. */
export const downloadsSupported = () => {
  try {
    return app?.supportsDownloads?.() === true;
  } catch {
    return false;
  }
};

/** @returns {boolean} */
function isMetered() {
  try {
    return app?.isMetered?.() === true;
  } catch {
    return false;
  }
}

/** @param {number} bytes */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.max(0.1, mb).toFixed(mb >= 10 ? 0 : 1)} MB`;
}

/** @param {PhoneDownloads} data */
function notifyAndroid(data) {
  if (!app?.downloading) return;
  const active = data.items.filter((item) => item.state === "running" || item.state === "queued");
  const first = active[0];
  try {
    app.downloading(
      JSON.stringify({
        active: active.length,
        title: first ? [first.title, first.detail].filter(Boolean).join(" ") : "",
        progress: first?.progress ?? 0,
      }),
    );
  } catch {
    // Notification update is best-effort.
  }
}

/** @param {string} key @param {{ season?: number, episode?: number }} [ref] @param {HTMLElement} [noteEl] */
export async function queueDownload(key, ref, noteEl) {
  if (!downloadsSupported()) return false;
  if (noteEl) {
    noteEl.hidden = false;
    noteEl.className = "small dim";
    noteEl.textContent = "Checking stream…";
  }
  try {
    /** @type {{ key: string, metered: boolean, season?: number, episode?: number }} */
    const body = { key, metered: isMetered() };
    if (ref) {
      body.season = ref.season;
      body.episode = ref.episode;
    }
    await ask("/api/downloads/add", body);
    if (noteEl) {
      noteEl.className = "ok small";
      noteEl.textContent = "Download started.";
    }
    dispatchEvent(new Event("downloadschange"));
    void ask("/api/downloads")
      .then((/** @type {PhoneDownloads} */ state) => {
        notifyAndroid(state);
        return undefined;
      })
      .catch(() => {});
    return true;
  } catch (error) {
    if (noteEl) {
      noteEl.className = "bad small";
      noteEl.textContent = message(error);
    }
    return false;
  }
}

/** @param {PhoneDownloadItem} item */
function stateText(item) {
  if (item.state === "completed") return formatBytes(item.bytes);
  if (item.state === "running") return `${item.progress}% · ${formatBytes(item.bytes)}`;
  if (item.state === "queued") return "Queued";
  if (item.state === "paused") return item.error ? item.error : `Paused · ${item.progress}%`;
  return item.error ?? "Failed";
}

/** @param {HTMLElement} content */
function focusedControlId(content) {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !content.contains(active)) return null;
  return active.dataset.dlFocus ?? null;
}

/** @param {HTMLElement} content @param {string | null} focusId */
function restoreControlFocus(content, focusId) {
  if (!focusId) return;
  const target = [...content.querySelectorAll("[data-dl-focus]")].find(
    (el) => el instanceof HTMLElement && el.dataset.dlFocus === focusId,
  );
  if (target instanceof HTMLElement) target.focus({ preventScroll: true });
}

/**
 * @param {PhoneDownloads} data
 * @param {HTMLElement} content
 * @param {HTMLElement} said
 * @param {() => Promise<void>} reload
 */
function renderDownloads(data, content, said, reload) {
  const previousFocus = focusedControlId(content);
  /** @param {string} path @param {object} body @param {() => void} [onFail] */
  const act = async (path, body, onFail) => {
    said.hidden = true;
    said.textContent = "";
    try {
      await ask(path, body);
      await reload();
    } catch (error) {
      onFail?.();
      said.textContent = message(error);
      said.hidden = false;
    }
  };
  const wifiBox = h("input", {
    type: "checkbox",
    role: "switch",
    "data-dl-focus": "wifi",
    checked: data.wifiOnly,
  });
  wifiBox.addEventListener("change", () => {
    const previous = data.wifiOnly;
    const wish = wifiBox.checked;
    wifiBox.disabled = true;
    void act("/api/downloads/wifi-only", { on: wish }, () => {
      wifiBox.checked = previous;
      wifiBox.disabled = false;
    }).finally(() => {
      if (wifiBox.isConnected) wifiBox.disabled = false;
    });
  });
  const spaceLine = h(
    "p",
    { class: "small dim" },
    `${formatBytes(data.usedBytes)} used · ${formatBytes(data.freeBytes)} free`,
  );
  const wifiToggle = h("label", { class: "choice" }, h("span", {}, "Wi-Fi only"), wifiBox);
  const list =
    data.items.length === 0
      ? h("p", { class: "dim small" }, "No downloads yet.")
      : h(
          "ul",
          { class: "dl-list" },
          ...data.items.map((item) => {
            const bar =
              item.state === "running" || (item.state === "paused" && item.progress > 0)
                ? (() => {
                    const fill = h("i");
                    fill.style.width = `${Math.max(2, item.progress)}%`;
                    return h("span", { class: "stat-bar", "aria-hidden": "true" }, fill);
                  })()
                : null;
            const actions = [];
            if (item.state === "completed") {
              actions.push(
                h(
                  "button",
                  {
                    class: "quiet",
                    type: "button",
                    "data-dl-focus": `${item.id}:play`,
                    click: () => {
                      dispatchEvent(new CustomEvent("playoffline", { detail: item.id }));
                    },
                  },
                  "Play",
                ),
              );
            } else if (item.state === "running" || item.state === "queued") {
              actions.push(
                h(
                  "button",
                  {
                    class: "quiet",
                    type: "button",
                    "data-dl-focus": `${item.id}:pause`,
                    click: () => void act("/api/downloads/pause", { id: item.id }),
                  },
                  "Pause",
                ),
              );
            } else {
              actions.push(
                h(
                  "button",
                  {
                    class: "quiet",
                    type: "button",
                    "data-dl-focus": `${item.id}:resume`,
                    click: () =>
                      void act("/api/downloads/resume", { id: item.id, metered: isMetered() }),
                  },
                  item.state === "failed" ? "Retry" : "Resume",
                ),
              );
            }
            actions.push(
              h(
                "button",
                {
                  class: "quiet",
                  type: "button",
                  "data-dl-focus": `${item.id}:delete`,
                  click: () => void act("/api/downloads/delete", { id: item.id }),
                },
                "Delete",
              ),
            );
            return h(
              "li",
              { class: "dl-row" },
              h(
                "div",
                { class: "dl-copy" },
                h("strong", {}, [item.title, item.detail].filter(Boolean).join(" · ")),
                h("small", { class: "dim" }, stateText(item)),
                bar,
              ),
              h("div", { class: "dl-actions" }, ...actions),
            );
          }),
        );
  content.replaceChildren(spaceLine, wifiToggle, list, said);
  restoreControlFocus(content, previousFocus);
}

export function openDownloads() {
  if (!downloadsSupported()) return;
  const controller = new AbortController();
  const said = h("p", { class: "bad small", role: "alert", hidden: true });
  const content = h(
    "div",
    { class: "source" },
    h("p", { class: "small dim", role: "status" }, "Loading…"),
  );
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let timer;
  let newest = 0;
  const load = async () => {
    const requestId = ++newest;
    try {
      /** @type {PhoneDownloads} */
      const data = await ask("/api/downloads", undefined, controller.signal);
      if (controller.signal.aborted || requestId !== newest) return;
      notifyAndroid(data);
      renderDownloads(data, content, said, load);
      const hasActive = data.items.some(
        (item) =>
          item.state === "running" ||
          item.state === "queued" ||
          (item.state === "paused" && item.error === "Waiting for Wi-Fi."),
      );
      if (hasActive && timer === undefined) {
        timer = setInterval(() => void load(), 1500);
      } else if (!hasActive && timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    } catch (error) {
      if (!controller.signal.aborted && requestId === newest) {
        if (!content.querySelector(".dl-list, .choice")) {
          content.replaceChildren(
            problem(message(error), () => {
              content.replaceChildren(h("p", { class: "small dim", role: "status" }, "Loading…"));
              void load();
            }),
          );
        } else {
          said.textContent = message(error);
          said.hidden = false;
          if (!content.contains(said)) content.append(said);
        }
      }
    }
  };
  sheet("Downloads", content, () => {
    controller.abort();
    if (timer !== undefined) clearInterval(timer);
  });
  void load();
}

/** Opens Downloads automatically on launch when offline and saved items exist. */
export async function maybeOpenOfflineDownloads() {
  if (!downloadsSupported()) return false;
  if (navigator.onLine !== false) return false;
  try {
    /** @type {PhoneDownloads} */
    const data = await ask("/api/downloads");
    if (data.items.some((item) => item.state === "completed")) {
      openDownloads();
      return true;
    }
  } catch {
    return false;
  }
  return false;
}
