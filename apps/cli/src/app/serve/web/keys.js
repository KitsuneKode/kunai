/**
 * TV remote and keyboard navigation across browsing, sheets, and playback.
 */

/** @typedef {"ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight"} Direction */
/** @typedef {{ left: number, top: number, width: number, height: number }} Rect */

/**
 * Pure spatial focus picker for arrow keys / D-pad remotes.
 *
 * @template T
 * @param {Rect} from
 * @param {readonly { item: T, rect: Rect }[]} candidates
 * @param {Direction} direction
 * @returns {T | null}
 */
export function pickNextFocusable(from, candidates, direction) {
  const fx = from.left + from.width / 2;
  const fy = from.top + from.height / 2;
  let best = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const { item, rect } of candidates) {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = cx - fx;
    const dy = cy - fy;

    let primary = 0;
    let secondary = 0;
    if (direction === "ArrowRight") {
      if (dx <= 4) continue;
      primary = dx;
      secondary = Math.abs(dy);
    } else if (direction === "ArrowLeft") {
      if (dx >= -4) continue;
      primary = -dx;
      secondary = Math.abs(dy);
    } else if (direction === "ArrowDown") {
      if (dy <= 4) continue;
      primary = dy;
      secondary = Math.abs(dx);
    } else {
      if (dy >= -4) continue;
      primary = -dy;
      secondary = Math.abs(dx);
    }
    const score = primary + secondary * 2.5;
    if (score < bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}

/**
 * Pure player shortcut classifier so tests can verify remote and media key bindings.
 *
 * @param {string} key
 * @returns {"toggle" | "play" | "pause" | "back10" | "forward10" | "volUp" | "volDown" | "prev" | "next" | "mute" | "fullscreen" | "close" | null}
 */
export function playerShortcut(key) {
  switch (key) {
    case " ":
    case "k":
    case "K":
    case "MediaPlayPause":
      return "toggle";
    case "MediaPlay":
      return "play";
    case "MediaPause":
    case "MediaStop":
      return "pause";
    case "ArrowLeft":
    case "MediaRewind":
      return "back10";
    case "ArrowRight":
    case "MediaFastForward":
      return "forward10";
    case "=":
    case "+":
    case "AudioVolumeUp":
      return "volUp";
    case "-":
    case "_":
    case "AudioVolumeDown":
      return "volDown";
    case "MediaTrackPrevious":
      return "prev";
    case "MediaTrackNext":
      return "next";
    case "m":
    case "M":
      return "mute";
    case "f":
    case "F":
      return "fullscreen";
    case "Escape":
    case "Backspace":
    case "BrowserBack":
    case "GoBack":
    case "XF86Back":
      return "close";
    default:
      return null;
  }
}

const BACK_KEYS = new Set(["Backspace", "BrowserBack", "GoBack", "XF86Back"]);
const DIRECTIONS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/**
 * Decides whether an arrow key should move spatial focus rather than stay inside a form control.
 * Single-line inputs yield on vertical arrows (and at text edges horizontally), and selects yield
 * on vertical arrows so a TV remote can reach every screen and setting without getting trapped.
 *
 * @param {{ tagName: string, type?: string, value?: string, selectionStart?: number | null, selectionEnd?: number | null, isContentEditable?: boolean } | null} target
 * @param {string} key
 */
export function shouldNavigateKey(target, key) {
  if (!target) return true;
  const tag = target.tagName.toUpperCase();
  if (tag === "TEXTAREA" || target.isContentEditable) return false;
  if (tag === "SELECT") return key === "ArrowUp" || key === "ArrowDown";
  if (tag === "INPUT") {
    const type = (target.type ?? "text").toLowerCase();
    if (type === "button" || type === "submit" || type === "checkbox" || type === "radio") {
      return true;
    }
    if (key === "ArrowUp" || key === "ArrowDown") return true;
    const len = target.value?.length ?? 0;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    if (key === "ArrowLeft") return len === 0 || (start === 0 && end === 0);
    if (key === "ArrowRight") return len === 0 || (start === len && end === len);
    return false;
  }
  return true;
}

/** @param {Element | null} target */
function isEditable(target) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) return true;
  if (tag === "INPUT") {
    const type = (target.getAttribute("type") ?? "text").toLowerCase();
    return type !== "button" && type !== "submit" && type !== "checkbox" && type !== "radio";
  }
  return false;
}

/** @returns {HTMLElement | null} */
function activeScope() {
  const dialogs = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter(
    (node) => node instanceof HTMLElement && !node.hidden && !node.inert,
  );
  const top = dialogs.at(-1);
  if (top instanceof HTMLElement) return top;
  return document.body;
}

/** @param {HTMLElement} scope */
function focusablesIn(scope) {
  return [
    ...scope.querySelectorAll("a[href],button,input,select,summary,textarea,[tabindex='0']"),
  ].filter(
    (/** @returns {node is HTMLElement} */ node) =>
      node instanceof HTMLElement &&
      !node.closest("[hidden],[inert]") &&
      node.getClientRects().length > 0 &&
      !node.matches(":disabled"),
  );
}

/**
 * Pure decision for whether a key in `#player` should act as a player shortcut
 * rather than spatial focus navigation. On a TV remote, arrows move between
 * controls whenever controls are showing or a control is focused; left/right
 * seek only when the video alone has focus. Volume stays on keyboard keys.
 *
 * @param {{
 *   key: string,
 *   controlsVisible: boolean,
 *   videoFocused: boolean,
 *   controlFocused: boolean,
 *   videoReady: boolean,
 *   locked: boolean,
 * }} state
 * @returns {ReturnType<typeof playerShortcut>}
 */
export function resolvePlayerKeyAction({
  key,
  controlsVisible,
  videoFocused,
  controlFocused,
  videoReady,
  locked,
}) {
  if (key === "ArrowUp" || key === "ArrowDown") return null;
  if (key === "ArrowLeft" || key === "ArrowRight") {
    if (controlsVisible || controlFocused || !videoFocused || !videoReady || locked) return null;
    return key === "ArrowLeft" ? "back10" : "forward10";
  }
  if (key === "Enter") {
    if (!controlsVisible && !controlFocused && videoFocused && videoReady && !locked) {
      return "toggle";
    }
    return null;
  }
  const action = playerShortcut(key);
  if (!action) return null;
  if (action === "close") return locked ? null : "close";
  if (locked) return null;
  if (key === " " && controlFocused) return null;
  if (action === "prev" || action === "next") return action;
  return videoReady ? action : null;
}

/** @param {KeyboardEvent} event @param {HTMLElement} player @param {() => void} dismiss */
function handlePlayerKey(event, player, dismiss) {
  const video = document.getElementById("video");
  if (!(video instanceof HTMLVideoElement)) return false;
  const screen = document.getElementById("screen");
  const transport = player.querySelector(".transport");
  const coveredVideo =
    screen instanceof HTMLElement &&
    (screen.classList.contains("covered-video") ||
      screen.classList.contains("failed") ||
      screen.classList.contains("external"));
  const controlsVisible =
    !coveredVideo &&
    transport instanceof HTMLElement &&
    !transport.classList.contains("asleep") &&
    transport.getClientRects().length > 0;
  const videoReady = !coveredVideo && video.readyState > 0;
  const active = document.activeElement;
  const videoFocused = active === video;
  const controlFocused =
    active instanceof HTMLElement &&
    player.contains(active) &&
    active !== player &&
    active !== video;
  const action = resolvePlayerKeyAction({
    key: event.key,
    controlsVisible,
    videoFocused,
    controlFocused,
    videoReady,
    locked: player.classList.contains("locked"),
  });
  if (!action) return false;
  event.preventDefault();
  switch (action) {
    case "toggle":
      if (video.paused) void video.play().catch(() => {});
      else video.pause();
      return true;
    case "play":
      void video.play().catch(() => {});
      return true;
    case "pause":
      video.pause();
      return true;
    case "back10":
      video.currentTime = Math.max(0, video.currentTime - 10);
      return true;
    case "forward10":
      video.currentTime = Number.isFinite(video.duration)
        ? Math.min(video.duration, video.currentTime + 10)
        : video.currentTime + 10;
      return true;
    case "volUp":
      video.muted = false;
      video.volume = Math.min(1, Number((video.volume + 0.1).toFixed(2)));
      return true;
    case "volDown":
      video.volume = Math.max(0, Number((video.volume - 0.1).toFixed(2)));
      return true;
    case "mute":
      video.muted = !video.muted;
      return true;
    case "prev":
      document.dispatchEvent(new Event("kunai:previous"));
      return true;
    case "next":
      document.dispatchEvent(new Event("kunai:next"));
      return true;
    case "fullscreen": {
      const target = screen ?? video;
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
      else void target.requestFullscreen?.().catch(() => {});
      return true;
    }
    case "close":
      dismiss();
      return true;
  }
}

let installed = false;

/** @param {{ covered: () => boolean, dismiss: () => void }} deps */
export function installKeys({ covered, dismiss }) {
  if (installed) return;
  installed = true;
  addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target instanceof Element ? event.target : null;
    const direction = DIRECTIONS.has(event.key);
    if (direction) {
      const control =
        target instanceof HTMLInputElement
          ? target
          : target instanceof HTMLElement
            ? { tagName: target.tagName, isContentEditable: target.isContentEditable }
            : null;
      if (!shouldNavigateKey(control, event.key)) return;
    } else if (isEditable(target)) {
      return;
    }

    const player = document.getElementById("player");
    const scope = activeScope();
    const playerOnTop = player instanceof HTMLElement && !player.hidden && scope === player;

    if (playerOnTop && handlePlayerKey(event, player, dismiss)) return;

    if (BACK_KEYS.has(event.key)) {
      if (covered()) {
        event.preventDefault();
        dismiss();
      } else if (history.state?.back) {
        event.preventDefault();
        history.back();
      }
      return;
    }

    if (!direction || !scope) return;
    const candidates = focusablesIn(scope);
    if (candidates.length === 0) return;
    const current = document.activeElement;
    if (!(current instanceof HTMLElement) || !scope.contains(current) || current === scope) {
      event.preventDefault();
      if (candidates[0] instanceof HTMLElement) candidates[0].focus();
      return;
    }
    const next = pickNextFocusable(
      current.getBoundingClientRect(),
      candidates
        .filter((item) => item !== current)
        .map((item) => ({ item, rect: item.getBoundingClientRect() })),
      /** @type {Direction} */ (event.key),
    );
    if (next instanceof HTMLElement) {
      event.preventDefault();
      next.focus();
      next.scrollIntoView({ block: "nearest", inline: "nearest" });
    } else if (current === document.getElementById("video")) {
      const fallback = candidates.find((item) => !item.closest(".handle")) ?? candidates[0];
      if (fallback instanceof HTMLElement) {
        event.preventDefault();
        fallback.focus();
        fallback.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }
  });
}
