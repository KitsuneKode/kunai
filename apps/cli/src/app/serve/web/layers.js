/** Each overlay owns one history entry, its focus and its cleanup. Never redraw the
 * page underneath on dismiss. That would reset the keyboard and horizontal rails.
 */
import { h, icon, need } from "./parts.js";

const main = need("view", HTMLElement);
const tabs = need("tabs", HTMLElement);
/** @type {{root: HTMLElement, opener: Element|null, end: () => void, id: number}[]} */
const stack = [];
let serial = 0;
// Safari doesn't focus buttons on touch. Keep the triggering control for VoiceOver.
/** @type {Element|null} */
let trigger = null;
document.addEventListener(
  "click",
  (event) => {
    trigger =
      event.target instanceof Element ? event.target.closest("button,a,input,select") : null;
    setTimeout(() => (trigger = null), 0);
  },
  true,
);
const top = () => stack.at(-1);
export const covered = () => stack.length > 0;

let closing = false;
function sync() {
  main.inert = tabs.inert = covered();
  document.documentElement.classList.toggle("covered", covered());
  for (const entry of stack) entry.root.inert = entry !== top();
}

/** @param {HTMLElement} root @param {()=>void} end @param {string} [address] */
export function present(root, end, address) {
  const id = ++serial;
  history.pushState({ layer: id }, "", address);
  stack.push({ root, end, id, opener: trigger ?? document.activeElement });
  root.style.setProperty("--level", String(5 + stack.length));
  root.hidden = false;
  root.tabIndex = -1;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  sync();
  root.focus({ preventScroll: true });
}

export function dismiss() {
  if (top() && !closing) {
    closing = true;
    history.back();
  }
}

/** Restore one or several layers on browser Back, including Android's hardware button.
 * @param {number} [id] */
export function unwind(id) {
  closing = false;
  while (stack.length && top()?.id !== id) {
    const item = stack.pop();
    if (!item) break;
    item.end();
    sync();
    const target = item.opener;
    if (target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true });
  }
}

/** @param {string} name @param {HTMLElement} content @param {()=>void} [end] @param {string} [address] */
export function sheet(name, content, end, address) {
  const close = h(
    "button",
    { class: "step", "aria-label": "Close " + name, click: dismiss },
    icon("failed"),
  );
  const head = h("header", { class: "handle" }, h("h2", {}, name), close);
  const panel = h("div", { class: "panel" }, head, content);
  const root = h(
    "section",
    {
      class: "sheet",
      "aria-label": name,
      click: (e) => {
        if (e.target === root) dismiss();
      },
    },
    panel,
  );
  document.body.append(root);
  present(
    root,
    () => {
      root.remove();
      end?.();
    },
    address,
  );
  return root;
}

addEventListener("keydown", (e) => {
  const root = top()?.root;
  if (!root || e.defaultPrevented) return;
  if (e.key === "Escape" && root.classList.contains("locked")) return;
  if (e.key === "Escape") {
    e.preventDefault();
    dismiss();
  }
  if (e.key !== "Tab") return;
  const stops = [
    ...root.querySelectorAll(
      "a[href],button,input,select,summary,textarea,video[controls],[tabindex='0']",
    ),
  ].filter(
    (/** @returns {node is HTMLElement} */ node) =>
      node instanceof HTMLElement && node.getClientRects().length > 0 && !node.matches(":disabled"),
  );
  const first = stops[0],
    last = stops.at(-1);
  if (document.activeElement === root || document.activeElement === (e.shiftKey ? first : last)) {
    e.preventDefault();
    const target = e.shiftKey ? last : first;
    if (target instanceof HTMLElement) target.focus();
  }
});

// Start only at a screen edge or a sheet handle. Leave scroll, pinch and scrub alone.
/** @type {{x:number,y:number,down:boolean,root:HTMLElement|undefined}|undefined} */
let drag;
addEventListener(
  "touchstart",
  (e) => {
    resetDrag();
    const t = e.touches[0];
    if (
      !t ||
      e.touches.length !== 1 ||
      !(e.target instanceof Element) ||
      e.target.closest("input,select,button,iframe")
    )
      return;
    const root = top()?.root;
    const down = !!e.target.closest(".handle");
    if ((down || t.clientX < 22) && !root?.classList.contains("locked"))
      drag = { x: t.clientX, y: t.clientY, down, root };
  },
  { passive: true },
);
function resetDrag() {
  if (drag?.root) drag.root.style.removeProperty("--pull");
  drag = undefined;
}
addEventListener("touchcancel", resetDrag);
addEventListener(
  "touchmove",
  (event) => {
    const t = event.touches[0];
    if (!t || !drag || event.touches.length !== 1) return resetDrag();
    if (drag.down && drag.root && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      drag.root.style.setProperty("--pull", Math.max(0, t.clientY - drag.y) + "px");
  },
  { passive: true },
);
addEventListener("touchend", (e) => {
  const d = drag,
    t = e.changedTouches[0];
  resetDrag();
  if (!d || !t || d.root !== top()?.root) return;
  const dx = t.clientX - d.x,
    dy = t.clientY - d.y;
  if (d.down ? dy > 65 && dy > Math.abs(dx) * 1.4 : dx > 72 && dx > Math.abs(dy) * 1.4) {
    if (d.root) dismiss();
    else if (history.state?.back) history.back();
  }
});

// WKWebView shrinks its visual viewport while leaving the layout viewport tall.
function viewport() {
  const v = window.visualViewport;
  if (!v || v.scale !== 1) return;
  document.documentElement.style.setProperty("--available", v.height + "px");
  document.documentElement.style.setProperty(
    "--keyboard",
    Math.max(0, innerHeight - v.height - v.offsetTop) + "px",
  );
}
window.visualViewport?.addEventListener("resize", viewport);
window.visualViewport?.addEventListener("scroll", viewport);
viewport();
