/**
 * My list, Favorites, Up Next, and everything that was watched.
 *
 * @import { PhoneCard, PhoneQueueItem, PhoneShelf } from "../phone-types"
 */

import { cardButton, grid } from "./cards.js";
import { downloadsSupported, openDownloads } from "./downloads.js";
import { openNotifications } from "./following.js";
import { dismiss, sheet } from "./layers.js";
import { h, icon, message } from "./parts.js";
import { drawing, go, settle } from "./places.js";
import { problem, searchBones } from "./states.js";
import { openStats } from "./stats.js";
import { ask } from "./talk.js";

/** Asks once more in its own place, because the history does not come back. @param {PhoneCard} card */
function watchedCard(card) {
  const remove = h(
    "button",
    { class: "step remove", type: "button", "aria-label": `Remove ${card.title} from the history` },
    icon("failed"),
  );
  const whole = h("div", { class: "kept" }, cardButton(card), remove);
  remove.addEventListener("click", () => {
    /** @type {HTMLElement|null} */
    let destination = null;
    const words = h("p", { class: "small", role: "status" }, "Remove it, and your place in it?");
    const sure = h(
      "div",
      { class: "source" },
      words,
      h(
        "button",
        {
          class: "go",
          type: "button",
          click: async () => {
            try {
              await ask("/api/forget", { key: card.key });
              // This mutation affects only the history grid. Keep the other cards mounted.
              if (!whole.isConnected) return;
              const neighbor = whole.nextElementSibling ?? whole.previousElementSibling;
              destination =
                neighbor?.querySelector("button.card") ?? document.querySelector("#view h1");
              const section = whole.closest("section");
              whole.remove();
              if (!neighbor) section?.remove();
              if (sure.isConnected) dismiss();
              else if (document.activeElement === document.body) destination?.focus();
            } catch (error) {
              words.classList.add("bad");
              words.textContent = message(error);
            }
          },
        },
        "Remove",
      ),
      h("button", { class: "quiet", type: "button", click: dismiss }, "Keep"),
    );
    sheet("Remove " + card.title + "?", sure, () => {
      // The underlying shelf becomes focusable after the layer has unwound.
      if (destination) queueMicrotask(() => destination?.focus());
    });
  });
  return whole;
}

/** @param {PhoneQueueItem[]} items @param {HTMLElement} section */
function drawQueue(items, section) {
  if (items.length === 0) {
    section.remove();
    return;
  }
  const note = h("p", { class: "bad small", role: "alert", hidden: true });
  const order = items.map((item) => item.id);
  /** @param {Record<string, unknown>} payload */
  const mutate = async (payload) => {
    note.hidden = true;
    try {
      /** @type {{ queue: PhoneQueueItem[] }} */
      const next = await ask("/api/queue", payload);
      drawQueue(next.queue, section);
    } catch (error) {
      note.textContent = message(error);
      note.hidden = false;
    }
  };
  const clear = h(
    "button",
    {
      class: "quiet",
      type: "button",
      click: () => {
        const words = h("p", { class: "small", role: "status" }, "Remove everything from Up Next?");
        sheet(
          "Clear Up Next?",
          h(
            "div",
            { class: "source" },
            words,
            h(
              "button",
              {
                class: "go",
                type: "button",
                click: async () => {
                  try {
                    /** @type {{ queue: PhoneQueueItem[] }} */
                    const next = await ask("/api/queue", { action: "clear", confirm: true });
                    dismiss();
                    drawQueue(next.queue, section);
                  } catch (error) {
                    words.classList.add("bad");
                    words.textContent = message(error);
                  }
                },
              },
              "Clear Up Next",
            ),
            h("button", { class: "quiet", type: "button", click: dismiss }, "Keep"),
          ),
        );
      },
    },
    "Clear Up Next",
  );
  section.replaceChildren(
    h("div", { class: "section-head" }, h("h2", {}, "Up Next"), clear),
    h(
      "ol",
      { class: "queue-list" },
      ...items.map((item, index) => {
        const move = (/** @type {number} */ delta) => {
          const target = index + delta;
          if (target < 0 || target >= order.length) return;
          const nextOrder = [...order];
          const current = nextOrder[index];
          const swap = nextOrder[target];
          if (!current || !swap) return;
          nextOrder[index] = swap;
          nextOrder[target] = current;
          void mutate({ action: "reorder", order: nextOrder });
        };
        return h(
          "li",
          { class: "queue-row" },
          h(
            "button",
            {
              class: "queue-open",
              type: "button",
              click: () => go({ view: "title", key: item.card.key }),
            },
            h("strong", {}, item.card.title),
            item.card.detail ? h("small", { class: "dim" }, item.card.detail) : null,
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
                "aria-label": `Move ${item.card.title} up in Up Next`,
                click: () => move(-1),
              },
              icon("up"),
            ),
            h(
              "button",
              {
                class: "step",
                type: "button",
                disabled: index === items.length - 1,
                "aria-label": `Move ${item.card.title} down in Up Next`,
                click: () => move(1),
              },
              icon("down"),
            ),
            h(
              "button",
              {
                class: "step queue-remove",
                type: "button",
                "aria-label": `Remove ${item.card.title} from Up Next`,
                click: () => void mutate({ action: "remove", id: item.id }),
              },
              icon("failed"),
            ),
          ),
        );
      }),
    ),
    note,
  );
}

/**
 * @param {HTMLElement} view
 * @param {AbortSignal} signal
 */
export async function showShelf(view, signal) {
  document.title = "My list | Kunai";
  const body = h("div", {}, searchBones());
  const alertsBtn = h(
    "button",
    { class: "quiet", type: "button", click: openNotifications },
    "New episodes",
  );
  const paintCount = (/** @type {number} */ count) => {
    alertsBtn.textContent = count > 0 ? `New episodes (${count})` : "New episodes";
  };
  const downloadsBtn = downloadsSupported()
    ? h("button", { class: "quiet", type: "button", click: openDownloads }, "Downloads")
    : null;
  const statsBtn = h("button", { class: "quiet", type: "button", click: openStats }, "Stats");
  view.replaceChildren(
    h(
      "header",
      { class: "heading shelf-heading" },
      h("h1", { tabindex: "-1" }, "My list"),
      h("div", { class: "shelf-tools" }, downloadsBtn, statsBtn, alertsBtn),
    ),
    body,
  );
  addEventListener(
    "notificationschange",
    (event) => {
      if (event instanceof CustomEvent && typeof event.detail === "number")
        paintCount(event.detail);
    },
    { signal },
  );
  void ask("/api/notifications", undefined, signal)
    .then((data) => {
      if (!signal.aborted && typeof data?.unreadCount === "number") paintCount(data.unreadCount);
      return undefined;
    })
    .catch(() => {});
  try {
    /** @type {PhoneShelf} */
    const {
      saved,
      favorites = [],
      queue = [],
      watched,
    } = await ask("/api/shelf", undefined, signal);
    if (signal.aborted) return;
    const queueSection = h("section", { class: "row" });
    if (queue.length > 0) drawQueue([...queue], queueSection);
    body.replaceChildren(
      saved.length > 0
        ? grid(saved)
        : problem(
            "Nothing saved yet. Open a title and tap My list to keep it here.",
            () => go({ view: "search" }),
            "Find something",
          ),
      ...(favorites.length > 0
        ? [h("section", { class: "row" }, h("h2", {}, "Favorites"), grid(favorites))]
        : []),
      ...(queue.length > 0 ? [queueSection] : []),
      ...(watched.length > 0
        ? [
            h(
              "section",
              { class: "row" },
              h("h2", {}, "History"),
              h("div", { class: "grid" }, ...watched.map(watchedCard)),
            ),
          ]
        : []),
    );
    settle();
  } catch (error) {
    if (!signal.aborted) body.replaceChildren(problem(message(error), drawing.show));
  }
}
