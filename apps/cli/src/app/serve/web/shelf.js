/**
 * My list, Favorites, Up Next, and everything that was watched.
 *
 * @import { PhoneCard, PhoneQueueItem, PhoneShelf } from "../phone-types"
 */

import { renderCalendar } from "./calendar.js";
import { cardButton } from "./cards.js";
import { downloadsSupported, openDownloads } from "./downloads.js";
import { openNotifications } from "./following.js";
import { dismiss, sheet } from "./layers.js";
import { h, icon, keepFocus, message } from "./parts.js";
import { drawing, go, settle } from "./places.js";
import { problem, searchBones, showSlowWords } from "./states.js";
import { openStats } from "./stats.js";
import { ask } from "./talk.js";

/** Initial batch size so a 500-title library paints fast and stays smooth on a phone. */
const SHELF_CHUNK = 48;

/**
 * Renders a grid progressively in chunks, appending more on scroll or button tap.
 *
 * @template T
 * @param {readonly T[]} items
 * @param {(item: T) => HTMLElement} renderItem
 * @param {string} className
 * @param {AbortSignal} signal
 */
function chunkedGrid(items, renderItem, className, signal) {
  let shown = Math.min(items.length, SHELF_CHUNK);
  const gridEl = h("div", { class: className }, ...items.slice(0, shown).map(renderItem));
  if (shown >= items.length) return [gridEl];
  /** @type {IntersectionObserver | undefined} */
  let observer;
  const moreBtn = h("button", { class: "quiet load-more", type: "button" });
  const sentinel = h("div", { class: "more-sentinel" }, moreBtn);
  const updateLabel = () => {
    const left = items.length - shown;
    moreBtn.textContent = `Show more (${left} left)`;
  };
  const appendNext = () => {
    if (signal.aborted || shown >= items.length) return;
    const nextEnd = Math.min(items.length, shown + SHELF_CHUNK);
    gridEl.append(...items.slice(shown, nextEnd).map(renderItem));
    shown = nextEnd;
    if (shown >= items.length) {
      observer?.disconnect();
      sentinel.remove();
    } else {
      updateLabel();
    }
  };
  updateLabel();
  moreBtn.addEventListener("click", appendNext);
  if ("IntersectionObserver" in window) {
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) appendNext();
      },
      { rootMargin: "320px" },
    );
    observer.observe(sentinel);
    signal.addEventListener("abort", () => observer?.disconnect(), { once: true });
  }
  return [gridEl, sentinel];
}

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

/**
 * @param {PhoneQueueItem[]} items
 * @param {HTMLElement} section
 * @param {{ serial: number }} state
 * @param {readonly string[]} [focusFallbacks]
 */
function drawQueue(items, section, state, focusFallbacks = []) {
  if (items.length === 0) {
    const hadFocus =
      document.activeElement instanceof HTMLElement && section.contains(document.activeElement);
    section.remove();
    if (hadFocus) {
      const heading = document.querySelector("#view h1");
      if (heading instanceof HTMLElement) heading.focus({ preventScroll: true });
    }
    return;
  }
  const note = h("p", { class: "bad small", role: "alert", hidden: true });
  const order = items.map((item) => item.id);
  /** @param {Record<string, unknown>} payload @param {readonly string[]} [fallbacks] */
  const mutate = async (payload, fallbacks = []) => {
    const mine = ++state.serial;
    note.hidden = true;
    try {
      /** @type {{ queue: PhoneQueueItem[] }} */
      const next = await ask("/api/queue", payload);
      if (mine !== state.serial || !section.isConnected) return;
      drawQueue(next.queue, section, state, fallbacks);
    } catch (error) {
      if (mine !== state.serial) return;
      note.textContent = message(error);
      note.hidden = false;
    }
  };
  const clear = h(
    "button",
    {
      class: "quiet",
      type: "button",
      "data-focus-key": "queue:clear",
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
                  const mine = ++state.serial;
                  try {
                    /** @type {{ queue: PhoneQueueItem[] }} */
                    const next = await ask("/api/queue", { action: "clear", confirm: true });
                    if (mine !== state.serial) return;
                    dismiss();
                    drawQueue(next.queue, section, state);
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
  keepFocus(
    section,
    () => {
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
              const fallback =
                delta < 0
                  ? [`queue:down:${item.id}`, `queue:open:${item.id}`]
                  : [`queue:up:${item.id}`, `queue:open:${item.id}`];
              void mutate({ action: "reorder", order: nextOrder }, fallback);
            };
            const neighbor = items[index + 1] ?? items[index - 1];
            const removeFallbacks = neighbor
              ? [`queue:remove:${neighbor.id}`, `queue:open:${neighbor.id}`, "queue:clear"]
              : ["queue:clear"];
            return h(
              "li",
              { class: "queue-row" },
              h(
                "button",
                {
                  class: "queue-open",
                  type: "button",
                  "data-focus-key": `queue:open:${item.id}`,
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
                    "data-focus-key": `queue:up:${item.id}`,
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
                    "data-focus-key": `queue:down:${item.id}`,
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
                    "data-focus-key": `queue:remove:${item.id}`,
                    "aria-label": `Remove ${item.card.title} from Up Next`,
                    click: () => void mutate({ action: "remove", id: item.id }, removeFallbacks),
                  },
                  icon("failed"),
                ),
              ),
            );
          }),
        ),
        note,
      );
    },
    focusFallbacks,
  );
}

/**
 * @param {HTMLElement} view
 * @param {AbortSignal} signal
 * @param {"library" | "calendar"} [section]
 */
export async function showShelf(view, signal, section = "library") {
  document.title = section === "calendar" ? "Calendar | Kunai" : "My list | Kunai";
  const body = h("div", {}, searchBones());
  const stopSlow = showSlowWords(body, "Loading your list…", signal);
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
  const switcher = h(
    "div",
    { class: "lane-switch shelf-switch", role: "tablist", "aria-label": "My list sections" },
    h(
      "button",
      {
        type: "button",
        class: "lane-option",
        role: "tab",
        "aria-selected": String(section === "library"),
        click: () => {
          if (section !== "library") go({ view: "list" }, true);
        },
      },
      "Saved & history",
    ),
    h(
      "button",
      {
        type: "button",
        class: "lane-option",
        role: "tab",
        "aria-selected": String(section === "calendar"),
        click: () => {
          if (section !== "calendar") go({ view: "calendar" }, true);
        },
      },
      "Calendar",
    ),
  );
  view.replaceChildren(
    h(
      "header",
      { class: "heading shelf-heading" },
      h("h1", { tabindex: "-1" }, "My list"),
      h("div", { class: "shelf-tools" }, downloadsBtn, statsBtn, alertsBtn),
    ),
    switcher,
    body,
  );
  addEventListener(
    "notificationschange",
    (event) => {
      if (event instanceof CustomEvent && Number.isFinite(event.detail)) paintCount(event.detail);
    },
    { signal },
  );
  void ask("/api/notifications", undefined, signal)
    .then((data) => {
      if (!signal.aborted && Number.isFinite(data?.unreadCount)) paintCount(data.unreadCount);
      return undefined;
    })
    .catch(() => {});
  if (section === "calendar") {
    stopSlow();
    await renderCalendar(body, signal);
    return;
  }
  try {
    /** @type {PhoneShelf} */
    const {
      saved,
      favorites = [],
      queue = [],
      watched,
    } = await ask("/api/shelf", undefined, signal);
    stopSlow();
    if (signal.aborted) return;
    const queueSection = h("section", { class: "row" });
    const queueState = { serial: 0 };
    if (queue.length > 0) drawQueue([...queue], queueSection, queueState);
    body.replaceChildren(
      ...(saved.length > 0
        ? chunkedGrid(saved, (card) => cardButton(card), "grid found", signal)
        : [
            problem(
              "Nothing saved yet. Open a title and tap My list to keep it here.",
              () => go({ view: "search" }),
              "Find something",
            ),
          ]),
      ...(favorites.length > 0
        ? [
            h(
              "section",
              { class: "row" },
              h("h2", {}, "Favorites"),
              ...chunkedGrid(favorites, (card) => cardButton(card), "grid found", signal),
            ),
          ]
        : []),
      ...(queue.length > 0 ? [queueSection] : []),
      ...(watched.length > 0
        ? [
            h(
              "section",
              { class: "row" },
              h("h2", {}, "History"),
              ...chunkedGrid(watched, watchedCard, "grid", signal),
            ),
          ]
        : []),
    );
    settle();
  } catch (error) {
    stopSlow();
    if (!signal.aborted) body.replaceChildren(problem(message(error), drawing.show));
  }
}
