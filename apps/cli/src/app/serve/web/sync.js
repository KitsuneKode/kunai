/**
 * Tracker sync controls for AniList and TMDB.
 *
 * @import { PhoneSync, PhoneSyncTracker } from "../phone-types"
 */

import { dismiss, sheet } from "./layers.js";
import { h, keepFocus, message } from "./parts.js";
import { app, ask } from "./talk.js";

/** @param {PhoneSyncTracker} tracker */
function stateLabel(tracker) {
  switch (tracker.state) {
    case "connected":
      return tracker.username ? `Connected as @${tracker.username}` : "Connected";
    case "paused":
      return tracker.username ? `Paused (@${tracker.username})` : "Paused";
    case "needs-reauth":
      return "Sign in again";
    case "unavailable":
      return "Unavailable";
    default:
      return "Not connected";
  }
}

/**
 * @param {PhoneSync} data
 * @param {HTMLElement} container
 * @param {HTMLElement} status
 * @param {AbortSignal} signal
 * @param {{ serial: number }} state
 */
function renderSync(data, container, status, signal, state) {
  /** @param {string} path @param {object} body */
  const act = async (path, body) => {
    const mine = ++state.serial;
    status.className = "small dim";
    const connecting = path.endsWith("/connect");
    status.textContent = connecting ? "Waiting for sign-in…" : "Updating…";
    let opened = false;
    const pollTimer = connecting
      ? setInterval(() => {
          if (opened || signal.aborted || mine !== state.serial) {
            clearInterval(pollTimer);
            return;
          }
          void ask("/api/sync", undefined, signal)
            .then((/** @type {PhoneSync} */ current) => {
              if (
                !opened &&
                !signal.aborted &&
                mine === state.serial &&
                current.authUrl &&
                current.authUrl.startsWith("https://")
              ) {
                opened = true;
                clearInterval(pollTimer);
                if (app?.openUrl) {
                  app.openUrl(current.authUrl);
                  status.textContent = "Approve Kunai in your browser to finish connecting.";
                } else {
                  const popup = open(current.authUrl, "_blank", "noopener");
                  status.replaceChildren(
                    popup
                      ? "Approve Kunai in your browser to finish connecting. "
                      : "Your browser blocked the sign-in window. ",
                    h(
                      "a",
                      { href: current.authUrl, target: "_blank", rel: "noopener noreferrer" },
                      "Open sign-in",
                    ),
                  );
                }
              }
              return undefined;
            })
            .catch(() => {});
        }, 200)
      : undefined;
    const stopPoll = () => {
      if (pollTimer !== undefined) clearInterval(pollTimer);
    };
    signal.addEventListener("abort", stopPoll, { once: true });
    try {
      /** @type {PhoneSync} */
      const next = await ask(path, body, signal);
      if (signal.aborted || mine !== state.serial) return;
      status.className = "ok small";
      status.textContent = next.message ?? "";
      renderSync(next, container, status, signal, state);
    } catch (error) {
      if (signal.aborted || mine !== state.serial) return;
      status.className = "bad small";
      status.textContent = message(error);
    } finally {
      stopPoll();
      signal.removeEventListener("abort", stopPoll);
    }
  };
  const rows = data.trackers.map((tracker) => {
    const linked = tracker.state === "connected" || tracker.state === "paused";
    const controls = [];
    if (linked) {
      controls.push(
        h(
          "button",
          {
            class: "quiet",
            type: "button",
            "data-focus-key": `sync:pause:${tracker.id}`,
            click: () =>
              void act("/api/sync/pause", {
                id: tracker.id,
                paused: tracker.state !== "paused",
              }),
          },
          tracker.state === "paused" ? "Resume" : "Pause",
        ),
      );
      if (data.canDisconnect !== false) {
        controls.push(
          h(
            "button",
            {
              class: "quiet",
              type: "button",
              "data-focus-key": `sync:disconnect:${tracker.id}`,
              click: () => {
                sheet(
                  `Disconnect ${tracker.name}?`,
                  h(
                    "div",
                    { class: "source" },
                    h("p", { class: "small" }, "Your library on this device stays."),
                    h(
                      "button",
                      {
                        class: "go",
                        type: "button",
                        click: () => {
                          dismiss();
                          void act("/api/sync/disconnect", { id: tracker.id, confirm: true });
                        },
                      },
                      "Disconnect",
                    ),
                    h("button", { class: "quiet", type: "button", click: dismiss }, "Cancel"),
                  ),
                );
              },
            },
            "Disconnect",
          ),
        );
      }
    } else if (data.canSignIn && tracker.state !== "unavailable") {
      controls.push(
        h(
          "button",
          {
            class: "quiet",
            type: "button",
            "data-focus-key": `sync:connect:${tracker.id}`,
            click: () => void act("/api/sync/connect", { id: tracker.id }),
          },
          tracker.state === "needs-reauth" ? "Sign in again" : "Connect",
        ),
      );
    }
    return h(
      "div",
      { class: "sync-row" },
      h(
        "div",
        { class: "sync-meta" },
        h("strong", {}, tracker.name),
        h("small", { class: "dim" }, stateLabel(tracker)),
      ),
      controls.length > 0 ? h("div", { class: "sync-actions" }, ...controls) : null,
    );
  });
  const anyConnected = data.trackers.some((t) => t.state === "connected");
  const waiting = (data.pending ?? 0) > 0;
  keepFocus(container, () => {
    container.replaceChildren(
      ...(data.note ? [h("p", { class: "small dim" }, data.note)] : []),
      ...rows,
      ...(anyConnected && waiting
        ? [
            h(
              "button",
              {
                class: "quiet",
                type: "button",
                "data-focus-key": "sync:push",
                click: () => void act("/api/sync/push", {}),
              },
              "Send now",
            ),
          ]
        : []),
    );
  });
}

/** @param {AbortSignal} signal */
export function syncSection(signal) {
  const container = h(
    "div",
    { class: "sync-list" },
    h("p", { class: "small dim" }, "Checking AniList and TMDB…"),
  );
  const status = h("p", { class: "small dim", role: "status" });
  const state = { serial: 0 };
  const mine = ++state.serial;
  void ask("/api/sync", undefined, signal)
    .then((/** @type {PhoneSync} */ data) => {
      if (!signal.aborted && mine === state.serial)
        renderSync(data, container, status, signal, state);
      return undefined;
    })
    .catch((error) => {
      if (!signal.aborted && mine === state.serial) {
        container.replaceChildren(h("p", { class: "small dim" }, message(error)));
      }
    });
  return [h("h2", {}, "AniList and TMDB"), container, status];
}
