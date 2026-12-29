/** Each overlay owns one history entry, its focus and its cleanup. Never redraw the
 * page underneath on dismiss. That would reset the keyboard and horizontal rails.
 */
import { h, icon, need } from "./parts.js";

const main = need("view", HTMLElement);
const tabs = need("tabs", HTMLElement);
/** @type {{root: HTMLElement, opener: Element|null, end: () => void, id: number, previous?: string | undefined}[]} */
const stack = [];
// A reload can keep the same URL and history state but none of its modal DOM.
// Never match a freshly allocated ID to a transient sheet from the old document.
const documentStart = performance.timeOrigin;
if (history.state?.layer) history.replaceState(null, "");
let serial = 0;
let discarded = 0;
const containsLayer = (/** @type {number} */ id) => stack.some((item) => item.id === id);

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
const top = () => stack[stack.length - 1];
export const covered = () => stack.length > 0;

let closing = false;
function sync() {
  main.inert = tabs.inert = covered();
  document.documentElement.classList.toggle("covered", covered());
  for (const entry of stack) entry.root.inert = entry !== top();
}

const FOCUSABLE = "a[href],button,input,select,summary,textarea,video[controls],[tabindex='0']";

/** @param {HTMLElement} root @returns {HTMLElement[]} */
function visibleStops(root) {
  /** @type {HTMLElement[]} */
  const out = [];
  for (const node of root.querySelectorAll(FOCUSABLE)) {
    if (
      node instanceof HTMLElement &&
      !node.closest("[hidden],[inert]") &&
      node.getClientRects().length > 0 &&
      !node.matches(":disabled")
    ) {
      out.push(node);
    }
  }
  return out;
}

/** Moves focus onto the first visible control in a sheet so TV focus is never hidden.
 * @param {HTMLElement} root
 * @param {boolean} [preferContent] */
export function focusLayer(root, preferContent = true) {
  if (top()?.root !== root) return;
  const stops = visibleStops(root);
  const target =
    (preferContent ? stops.find((node) => !node.closest(".handle")) : undefined) ??
    stops[0] ??
    root;
  target.focus({ preventScroll: true });
}

/** @param {HTMLElement} root @param {()=>void} end @param {string} [address] @param {number} [restoreId] */
export function present(root, end, address, restoreId) {
  const id = restoreId ?? ++serial;
  const before = location.search;
  if (!restoreId)
    history.pushState(
      {
        layer: id,
        documentStart,
        parent: top()?.id,
        title: !!address,
        base: history.state?.base ?? location.search,
      },
      "",
      address,
    );
  // Some WebKit views loaded from an HTML string change the URL but keep
  // neither the state nor a Back entry. Never wait for popstate in that case.
  const previous = history.state?.layer === id ? undefined : before;
  stack.push({ root, end, id, previous, opener: trigger ?? document.activeElement });
  root.style.setProperty("--level", String(5 + stack.length));
  root.hidden = false;
  root.tabIndex = -1;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  sync();
  focusLayer(root);
}

/** Only video-owned sheets close when playback changes. Keep the episode picker below.
 * @param {HTMLElement} owner */
export function dismissAbove(owner) {
  const index = stack.findIndex((item) => item.root === owner);
  if (index < 0 || index === stack.length - 1 || closing) return;
  if (top()?.previous !== undefined) return unwind(stack[index]?.id);
  closing = true;
  history.go(index + 1 - stack.length);
}

/** Pairing invalidates every modal in the previous session, including Forward entries. */
export function resetLayers() {
  discarded = serial;
  const depth = stack.filter((entry) => entry.previous === undefined).length;
  const pending = closing;
  unwind();
  if (!depth) return Promise.resolve();
  return new Promise((resolve) => {
    const reachedPage = () => {
      if (history.state?.layer && history.state.documentStart === documentStart) {
        history.back();
        return;
      }
      removeEventListener("popstate", reachedPage);
      resolve(undefined);
    };
    addEventListener("popstate", reachedPage);
    if (!pending) history.go(-depth);
  });
}

/** Restore an existing layer or reuse a closed title's history entry on Forward.
 * Transient menus and playback sessions cannot be resumed by a history entry alone. */
export function reconcile() {
  if (history.state?.layer && history.state.documentStart !== documentStart)
    history.replaceState(null, "");
  const state = history.state;
  if (!state?.layer || containsLayer(state.layer)) {
    unwind(state?.layer);
    return false;
  }
  if (state.title && state.layer > discarded && (!state.parent || containsLayer(state.parent)))
    return true;
  history.back();
  return null;
}

export function dismiss() {
  if (top() && !closing) {
    if (top()?.previous !== undefined) {
      unwind(stack.at(-2)?.id);
      if (!covered()) dispatchEvent(new Event("layersclosed"));
      return;
    }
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
    if (item.previous !== undefined) history.replaceState(null, "", "/" + item.previous);
    item.end();
    sync();
    const target = item.opener;
    const exposed = top()?.root;
    if (
      target instanceof HTMLElement &&
      target.isConnected &&
      target !== document.body &&
      !target.closest("[hidden],[inert]") &&
      target.getClientRects().length > 0 &&
      (!exposed || exposed.contains(target))
    ) {
      target.focus({ preventScroll: true });
    } else if (exposed) {
      focusLayer(exposed);
    } else {
      visibleStops(main)[0]?.focus({ preventScroll: true });
    }
  }
}

/** @param {string} name @param {HTMLElement} content @param {()=>void} [end] @param {string} [address] @param {number} [restoreId] */
export function sheet(name, content, end, address, restoreId) {
  const close = h(
    "button",
    { class: "step", "aria-label": "Close " + name, click: dismiss },
    icon("failed"),
  );
  const head = h(
    "header",
    { class: "handle" },
    h("h2", {}, name),
    h("div", { class: "handle-actions" }, close),
  );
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
    restoreId,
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
  const stops = visibleStops(root);
  const first = stops[0],
    last = stops[stops.length - 1];
  if (document.activeElement === root || document.activeElement === (e.shiftKey ? first : last)) {
    e.preventDefault();
    const target = e.shiftKey ? last : first;
    if (target instanceof HTMLElement) target.focus();
  }
});

// Focus must never slip behind an open sheet (for example after an async refresh).
document.addEventListener("focusin", (event) => {
  const root = top()?.root;
  if (!root) return;
  if (event.target instanceof Node && root.contains(event.target)) return;
  focusLayer(root);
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
      e.target.closest("input,select,textarea,iframe")
    )
      return;
    const root = top()?.root;
    // Episode buttons span the entire row, including the Back gesture area.
    const down = !e.target.closest("button") && !!e.target.closest(".handle");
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
