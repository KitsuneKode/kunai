/**
 * In-app new-episode notifications for followed titles.
 *
 * @import { PhoneNotifications } from "../phone-types"
 */

import { dismiss, sheet } from "./layers.js";
import { h, message } from "./parts.js";
import { go } from "./places.js";
import { ask } from "./talk.js";

/** @param {PhoneNotifications} data @param {HTMLElement} content */
function renderNotifications(data, content) {
  const said = h("p", { class: "bad small", role: "alert", hidden: true });
  /** @param {{ dedupKey?: string, all?: true }} body */
  const mark = async (body) => {
    said.hidden = true;
    try {
      /** @type {PhoneNotifications} */
      const next = await ask("/api/notifications/read", body);
      dispatchEvent(new CustomEvent("notificationschange", { detail: next.unreadCount }));
      renderNotifications(next, content);
    } catch (error) {
      said.textContent = message(error);
      said.hidden = false;
    }
  };
  if (data.items.length === 0) {
    content.replaceChildren(h("p", { class: "dim notice-empty" }, "No new episodes yet."));
    return;
  }
  const markAll =
    data.unreadCount > 0
      ? h(
          "button",
          {
            class: "quiet",
            type: "button",
            click: () => void mark({ all: true }),
          },
          "Mark all read",
        )
      : null;
  content.replaceChildren(
    ...(markAll ? [h("div", { class: "notice-head" }, markAll)] : []),
    h(
      "ul",
      { class: "notice-list" },
      ...data.items.map((item) =>
        h(
          "li",
          { class: item.read ? "notice-row read" : "notice-row" },
          h(
            "button",
            {
              class: "notice-open",
              type: "button",
              click: () => {
                if (!item.read) void mark({ dedupKey: item.dedupKey });
                if (item.key) {
                  dismiss();
                  go({ view: "title", key: item.key });
                }
              },
            },
            h("strong", {}, item.title),
            h("small", { class: "dim" }, item.body),
          ),
          !item.read
            ? h(
                "button",
                {
                  class: "quiet notice-mark",
                  type: "button",
                  "aria-label": `Mark ${item.title} read`,
                  click: () => void mark({ dedupKey: item.dedupKey }),
                },
                "Read",
              )
            : null,
        ),
      ),
    ),
    said,
  );
}

export function openNotifications() {
  const controller = new AbortController();
  const content = h(
    "div",
    { class: "source" },
    h("p", { class: "dim small", role: "status" }, "Loading…"),
  );
  sheet("New episodes", content, () => controller.abort());
  void ask("/api/notifications", undefined, controller.signal)
    .then((/** @type {PhoneNotifications} */ data) => {
      if (controller.signal.aborted) return undefined;
      dispatchEvent(new CustomEvent("notificationschange", { detail: data.unreadCount }));
      renderNotifications(data, content);
      return undefined;
    })
    .catch((error) => {
      if (!controller.signal.aborted)
        content.replaceChildren(h("p", { class: "bad small", role: "alert" }, message(error)));
    });
}
