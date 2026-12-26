/**
 * My list, and everything that was watched.
 *
 * @import { PhoneCard, PhoneShelf } from "../phone-types"
 */

import { cardButton, grid } from "./cards.js";
import { dismiss, sheet } from "./layers.js";
import { h, icon, message } from "./parts.js";
import { drawing, go, settle } from "./places.js";
import { problem, searchBones } from "./states.js";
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
              if (sure.isConnected) {
                whole.remove();
                dismiss();
              }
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
    sheet("Remove " + card.title + "?", sure);
  });
  return whole;
}

/**
 * @param {HTMLElement} view
 * @param {AbortSignal} signal
 */
export async function showShelf(view, signal) {
  document.title = "My list | Kunai";
  const body = h("div", {}, searchBones());
  view.replaceChildren(h("header", { class: "heading" }, h("h1", {}, "My list")), body);
  try {
    /** @type {PhoneShelf} */
    const { saved, watched } = await ask("/api/shelf", undefined, signal);
    if (signal.aborted) return;
    body.replaceChildren(
      saved.length > 0
        ? grid(saved)
        : problem(
            "Nothing saved yet. Open a title and tap My list to keep it here.",
            () => go({ view: "search" }),
            "Find something",
          ),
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
