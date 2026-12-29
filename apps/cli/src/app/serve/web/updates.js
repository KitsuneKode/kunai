/**
 * Android app updates inside Settings, and the one-time note after an update.
 * Hidden in browsers and on iPhone.
 *
 * @import { PhoneUpdateState } from "../phone-types"
 */

import { h } from "./parts.js";
import { app } from "./talk.js";

/** @type {MessagePort | undefined} */
let controls;
let seen = false;
if (app?.updateState) {
  addEventListener("message", (event) => {
    if (event.source || event.data !== "kunai-updates" || !event.ports[0]) return;
    controls = event.ports[0];
    if (seen) controls.postMessage("seen", []);
    dispatchEvent(new Event("kunaiupdate"));
  });
}

/** @returns {PhoneUpdateState | null} */
function readState() {
  if (!app?.updateState) return null;
  try {
    return JSON.parse(app.updateState());
  } catch {
    return null;
  }
}

/** @param {PhoneUpdateState} now */
export function updateSummary(now) {
  const next = now.availableVersion;
  let text = "";
  let bad = false;
  switch (now.state) {
    case "checking":
      text = "Checking for updates…";
      break;
    case "up-to-date":
      text = `Up to date (${now.version})`;
      break;
    case "available":
      text = next ? `Version ${next} is available.` : "An update is available.";
      break;
    case "waiting-wifi":
      text =
        now.detail ||
        (next ? `Version ${next} will download on Wi-Fi.` : "Will download on Wi-Fi.");
      break;
    case "downloading":
      text =
        now.progress !== undefined && now.progress >= 0
          ? `Downloading ${next || "update"}… ${now.progress}%`
          : `Downloading ${next || "update"}…`;
      break;
    case "ready":
      text = now.detail || (next ? `Version ${next} is ready to install.` : "Update ready.");
      break;
    case "installing":
      text = next ? `Installing ${next}…` : "Installing update…";
      break;
    case "needs-permission":
      text = now.detail || "Allow Kunai to install updates so new versions arrive automatically.";
      break;
    case "offline":
      text = now.detail || "Turn off offline mode to check for updates.";
      break;
    case "failed":
      text = now.detail || "The update could not be completed.";
      bad = true;
      break;
    default:
      text = now.mode === "off" ? "Updates are off." : `Installed version ${now.version}`;
      break;
  }
  if (now.mode === "auto" && now.needsPermission && now.state !== "needs-permission") {
    text =
      now.state === "up-to-date" || now.state === "idle"
        ? "Allow Kunai to install updates so new versions arrive automatically."
        : text;
  }
  /** @type {Record<string, string>} */
  const labels = {
    check: "Check now",
    update: "Update",
    install: "Install",
    allow: "Allow",
    retry: "Try again",
  };
  const action = now.action ? { id: now.action, label: labels[now.action] ?? "Update" } : null;
  return { text, bad, action };
}

/**
 * The Settings nodes for Android updates, or null outside the Android app.
 *
 * @param {AbortSignal} signal
 * @returns {Node[] | null}
 */
export function updateSection(signal) {
  const initial = readState();
  if (!initial) return null;

  const versionNote = h("small", { class: "dim" }, `Version ${initial.version}`);
  const select = h(
    "select",
    { "aria-label": "Updates" },
    h("option", { value: "auto" }, "Automatic"),
    h("option", { value: "ask" }, "Ask me"),
    h("option", { value: "off" }, "Off"),
  );
  select.value = initial.mode;
  select.addEventListener("change", () => {
    controls?.postMessage("mode:" + select.value, []);
  });

  const statusLine = h("div", { class: "choice" });
  const render = () => {
    const now = readState();
    if (!now) return;
    versionNote.textContent = `Version ${now.version}`;
    select.disabled = !controls || now.state === "installing";
    if (select.value !== now.mode) select.value = now.mode;
    const { text, bad, action } = updateSummary(now);
    const words = h(
      "span",
      {
        class: bad ? "small bad" : "small dim",
        role: bad ? "alert" : "status",
      },
      text,
    );
    const button = action
      ? h(
          "button",
          {
            class:
              action.id === "allow" || action.id === "install" || action.id === "update"
                ? "go"
                : "quiet",
            disabled: !controls,
            click: () => controls?.postMessage(action.id, []),
          },
          action.label,
        )
      : null;
    statusLine.replaceChildren(...(button ? [words, button] : [words]));
  };

  render();
  addEventListener("kunaiupdate", render, { signal });
  return [
    h("h2", {}, "Kunai for Android"),
    h("label", { class: "choice" }, h("span", {}, "Updates", versionNote), select),
    statusLine,
  ];
}

/**
 * Shown once on Home after the app updates itself.
 *
 * @returns {HTMLElement | null}
 */
export function updatedNotice() {
  const now = readState();
  if (seen || !now?.updatedTo) return null;
  seen = true;
  controls?.postMessage("seen", []);
  const box = h(
    "div",
    { class: "notice", role: "status" },
    h("span", {}, `Updated to version ${now.updatedTo}.`),
    h(
      "button",
      {
        click: () => {
          box.remove();
        },
      },
      "OK",
    ),
  );
  return box;
}
