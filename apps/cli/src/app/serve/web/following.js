/**
 * In-app new-episode notifications for followed titles.
 *
 * @import { PhoneNotifications } from "../phone-types"
 */

import { dismiss, focusLayer, sheet } from "./layers.js";
import { h, message } from "./parts.js";
import { go } from "./places.js";
import { problem } from "./states.js";
import { ask } from "./talk.js";

/**
 * @param {PhoneNotifications} data
 * @param {HTMLElement} content
 * @param {HTMLElement} root
 */
function renderNotifications(data, content, root) {
  const said = h("p", { class: "bad small", role: "alert", hidden: true });
  /** @param {{ dedupKey?: string, all?: true }} body */
  const mark = async (body) => {
    said.hidden = true;
    try {
      /** @type {PhoneNotifications} */
      const next = await ask("/api/notifications/read", body);
      dispatchEvent(new CustomEvent("notificationschange", { detail: next.unreadCount }));
      renderNotifications(next, content, root);
    } catch (error) {
      said.textContent = message(error);
      said.hidden = false;
    }
  };

  // Keep "Mark all read" right in the sheet header row when unread items exist.
  root.querySelector(".handle-action")?.remove();
  if (data.unreadCount > 0) {
    const actions = root.querySelector(".handle-actions");
    const markAll = h(
      "button",
      {
        class: "quiet handle-action",
        type: "button",
        click: () => void mark({ all: true }),
      },
      "Mark all read",
    );
    actions?.prepend(markAll);
  }

  if (data.items.length === 0) {
    content.replaceChildren(h("p", { class: "dim notice-empty" }, "No new episodes yet."));
    return;
  }
  content.replaceChildren(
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
                "Mark read",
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
  const root = sheet("New episodes", content, () => controller.abort());
  const load = () => {
    content.replaceChildren(h("p", { class: "dim small", role: "status" }, "Loading…"));
    void ask("/api/notifications", undefined, controller.signal)
      .then((/** @type {PhoneNotifications} */ data) => {
        if (controller.signal.aborted) return undefined;
        dispatchEvent(new CustomEvent("notificationschange", { detail: data.unreadCount }));
        renderNotifications(data, content, root);
        focusLayer(root);
        return undefined;
      })
      .catch((error) => {
        if (!controller.signal.aborted) content.replaceChildren(problem(message(error), load));
      });
  };
  load();
}
