/**
 * Sources sheet: order, on/off toggles, default per lane, recent failures, and forget failures.
 *
 * @import { PhoneSourceItem, PhoneSources, PhoneSourcesLane } from "../phone-types"
 */

import { sheet } from "./layers.js";
import { h, icon, message } from "./parts.js";
import { problem } from "./states.js";
import { ask } from "./talk.js";

/** Opens the Sources management sheet over Settings. */
export function openSources() {
  const body = h(
    "div",
    { class: "sources-manager" },
    h("p", { class: "dim", role: "status" }, "Loading sources…"),
  );
  sheet("Sources", body);
  void load(body);
}

/** @param {HTMLElement} body */
async function load(body) {
  try {
    /** @type {PhoneSources} */
    const data = await ask("/api/sources");
    render(body, data);
  } catch (error) {
    body.replaceChildren(problem(message(error), () => void load(body)));
  }
}

/**
 * @param {HTMLElement} body
 * @param {PhoneSources} data
 * @param {string} [notice]
 */
function render(body, data, notice) {
  const said = h(
    "p",
    { class: notice ? "ok small" : "bad small", role: "status" },
    notice ?? "",
  );
  /** @param {Record<string, unknown>} change @param {string} [okText] */
  const send = async (change, okText) => {
    said.className = "small";
    said.textContent = "";
    try {
      /** @type {PhoneSources} */
      const next = await ask("/api/sources", change);
      render(body, next, okText);
    } catch (error) {
      said.className = "bad small";
      said.setAttribute("role", "alert");
      said.textContent = message(error);
    }
  };
  /** @param {Record<string, unknown>} change @param {string} okText */
  const reset = async (change, okText) => {
    said.className = "small";
    said.textContent = "";
    try {
      /** @type {PhoneSources} */
      const next = await ask("/api/sources/reset", change);
      render(body, next, okText);
    } catch (error) {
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

    const picker = h(
      "select",
      { "aria-label": `${lane.label} default source` },
      ...enabledItems.map((item) => h("option", { value: item.id }, item.name)),
    );
    picker.value = defaultItem?.id ?? enabledItems[0]?.id ?? "";
    picker.addEventListener("change", () => {
      void send({ lane: lane.lane, defaultId: picker.value }, "Default source updated.");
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
        void send({ lane: lane.lane, order: nextOrder });
      };
      const toggle = h("input", {
        type: "checkbox",
        role: "switch",
        checked: item.enabled,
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
        void send({ lane: lane.lane, id: item.id, enabled: wish });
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
              click: () =>
                void reset({ lane: lane.lane }, `Forgot failures for ${lane.label.toLowerCase()}.`),
            },
            `Forget ${lane.label.toLowerCase()} failures (${failingCount})`,
          )
        : null,
    );
  };

  body.replaceChildren(
    ...data.lanes.map(drawLane),
    h(
      "button",
      {
        class: "quiet",
        type: "button",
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
}
