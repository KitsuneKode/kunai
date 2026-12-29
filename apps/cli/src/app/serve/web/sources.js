/**
 * Sources sheet: order, on/off toggles, default per lane, recent failures, and forget failures.
 *
 * @import { PhoneSourceItem, PhoneSources, PhoneSourcesLane } from "../phone-types"
 */

import { sheet } from "./layers.js";
import { h, icon, keepFocus, message } from "./parts.js";
import { problem } from "./states.js";
import { ask } from "./talk.js";

/** Opens the Sources management sheet over Settings. */
export function openSources() {
  const controller = new AbortController();
  const state = { serial: 0 };
  const body = h(
    "div",
    { class: "sources-manager" },
    h("p", { class: "dim", role: "status" }, "Loading sources…"),
  );
  sheet("Sources", body, () => controller.abort());
  void load(body, controller.signal, state);
}

/** @param {HTMLElement} body @param {AbortSignal} signal @param {{ serial: number }} state */
async function load(body, signal, state) {
  const mine = ++state.serial;
  try {
    /** @type {PhoneSources} */
    const data = await ask("/api/sources", undefined, signal);
    if (signal.aborted || mine !== state.serial) return;
    render(body, data, signal, state);
  } catch (error) {
    if (signal.aborted || mine !== state.serial) return;
    body.replaceChildren(problem(message(error), () => void load(body, signal, state)));
  }
}

/**
 * @param {HTMLElement} body
 * @param {PhoneSources} data
 * @param {AbortSignal} signal
 * @param {{ serial: number }} state
 * @param {string} [notice]
 * @param {readonly string[]} [focusFallbacks]
 */
function render(body, data, signal, state, notice, focusFallbacks = []) {
  const said = h("p", { class: notice ? "ok small" : "bad small", role: "status" }, notice ?? "");
  /**
   * @param {Record<string, unknown>} change
   * @param {string} [okText]
   * @param {() => void} [onError]
   * @param {readonly string[]} [fallbacks]
   */
  const send = async (change, okText, onError, fallbacks) => {
    const mine = ++state.serial;
    said.className = "small";
    said.textContent = "";
    try {
      /** @type {PhoneSources} */
      const next = await ask("/api/sources", change);
      if (signal.aborted || mine !== state.serial) return;
      render(body, next, signal, state, okText, fallbacks);
    } catch (error) {
      if (signal.aborted || mine !== state.serial) return;
      onError?.();
      said.className = "bad small";
      said.setAttribute("role", "alert");
      said.textContent = message(error);
    }
  };
  /** @param {Record<string, unknown>} change @param {string} okText */
  const reset = async (change, okText) => {
    const mine = ++state.serial;
    said.className = "small";
    said.textContent = "";
    try {
      /** @type {PhoneSources} */
      const next = await ask("/api/sources/reset", change);
      if (signal.aborted || mine !== state.serial) return;
      render(body, next, signal, state, okText, ["reset:all"]);
    } catch (error) {
      if (signal.aborted || mine !== state.serial) return;
      said.className = "bad small";
      said.setAttribute("role", "alert");
      said.textContent = message(error);
    }
  };

  /** @param {PhoneSourcesLane} lane */
  const drawLane = (lane) => {
    const enabledCount = lane.items.filter((item) => item.enabled).length;
    const enabledItems = lane.items.filter((item) => item.enabled);
    const defaultItem = lane.items.find((item) => item.default);
    const failingCount = lane.items.filter((item) => item.failing).length;
    const order = lane.items.map((item) => item.id);

    const keptDefault = defaultItem?.id ?? enabledItems[0]?.id ?? "";
    const picker = h(
      "select",
      {
        "data-focus-key": `default:${lane.lane}`,
        "aria-label": `${lane.label} default source`,
      },
      ...enabledItems.map((item) => h("option", { value: item.id }, item.name)),
    );
    picker.value = keptDefault;
    picker.addEventListener("change", () => {
      void send({ lane: lane.lane, defaultId: picker.value }, "Default source updated.", () => {
        picker.value = keptDefault;
      });
    });

    /** @param {PhoneSourceItem} item @param {number} index */
    const row = (item, index) => {
      const move = (/** @type {number} */ delta) => {
        const target = index + delta;
        if (target < 0 || target >= order.length) return;
        const nextOrder = [...order];
        const current = nextOrder[index];
        const swap = nextOrder[target];
        if (!current || !swap) return;
        nextOrder[index] = swap;
        nextOrder[target] = current;
        const fallback =
          delta < 0
            ? [`down:${lane.lane}:${item.id}`, `toggle:${lane.lane}:${item.id}`]
            : [`up:${lane.lane}:${item.id}`, `toggle:${lane.lane}:${item.id}`];
        void send({ lane: lane.lane, order: nextOrder }, undefined, undefined, fallback);
      };
      const keptEnabled = item.enabled;
      const toggle = h("input", {
        type: "checkbox",
        role: "switch",
        checked: keptEnabled,
        "data-focus-key": `toggle:${lane.lane}:${item.id}`,
        "aria-label": `${item.name} in ${lane.label}`,
      });
      if (item.enabled && enabledCount <= 1) {
        toggle.title = "Keep at least one source turned on.";
      }
      toggle.addEventListener("change", () => {
        const wish = toggle.checked;
        if (!wish && enabledCount <= 1) {
          toggle.checked = true;
          said.className = "bad small";
          said.setAttribute("role", "alert");
          said.textContent = "Keep at least one source turned on.";
          return;
        }
        void send({ lane: lane.lane, id: item.id, enabled: wish }, undefined, () => {
          toggle.checked = keptEnabled;
        });
      });

      const meta = [
        item.default ? h("span", { class: "source-tag" }, "Default") : null,
        item.failing
          ? h("span", { class: "source-tag bad" }, icon("failed"), item.status ?? "Failed lately")
          : null,
        !item.enabled ? h("span", { class: "dim small" }, "Off") : null,
      ].filter(Boolean);

      return h(
        "li",
        { class: "source-row" },
        h(
          "div",
          { class: "source-main" },
          h("strong", {}, item.name),
          meta.length > 0 ? h("div", { class: "source-meta" }, ...meta) : null,
        ),
        h(
          "div",
          { class: "source-controls" },
          h(
            "button",
            {
              class: "step",
              type: "button",
              disabled: index === 0,
              "data-focus-key": `up:${lane.lane}:${item.id}`,
              "aria-label": `Move ${item.name} up`,
              click: () => move(-1),
            },
            icon("up"),
          ),
          h(
            "button",
            {
              class: "step",
              type: "button",
              disabled: index === lane.items.length - 1,
              "data-focus-key": `down:${lane.lane}:${item.id}`,
              "aria-label": `Move ${item.name} down`,
              click: () => move(1),
            },
            icon("down"),
          ),
          toggle,
        ),
      );
    };

    return h(
      "section",
      { class: "source-lane" },
      h("h2", {}, lane.label),
      enabledItems.length > 0
        ? h("label", { class: "choice" }, h("span", {}, "Try first"), picker)
        : null,
      h("ol", { class: "source-list" }, ...lane.items.map(row)),
      failingCount > 0
        ? h(
            "button",
            {
              class: "quiet",
              type: "button",
              "data-focus-key": `reset:${lane.lane}`,
              click: () =>
                void reset({ lane: lane.lane }, `Forgot failures for ${lane.label.toLowerCase()}.`),
            },
            `Forget ${lane.label.toLowerCase()} failures (${failingCount})`,
          )
        : null,
    );
  };

  keepFocus(
    body,
    () => {
      body.replaceChildren(
        ...data.lanes.map(drawLane),
        h(
          "button",
          {
            class: "quiet",
            type: "button",
            "data-focus-key": "reset:all",
            click: () => void reset({}, "Forgot all source failures."),
          },
          "Forget all source failures",
        ),
        said,
        h(
          "p",
          { class: "small dim" },
          "Uses the same order and switches as the terminal. At least one source stays on.",
        ),
      );
    },
    focusFallbacks,
  );
}
