/** Inline video controls. The system still owns fullscreen video and picture in picture. */
import { dismiss } from "./layers.js";
import { clock, h, icon } from "./parts.js";

/**
 * @param {HTMLVideoElement} video
 * @param {HTMLElement} player
 * @param {HTMLElement} screen
 * @param {()=>void} options
 * @param {()=>void} next
 */
export function controls(video, player, screen, options, next) {
  /** @param {string} name @param {Parameters<typeof icon>[0]} symbol @param {()=>void} click */
  function button(name, symbol, click) {
    return h(
      "button",
      { class: "step", "data-icon": symbol, "aria-label": name, title: name, click },
      icon(symbol),
    );
  }
  const status = h("output", { class: "hint", hidden: true });
  /** @type {ReturnType<typeof setTimeout>|undefined} */
  let timer;
  /** @type {ReturnType<typeof setTimeout>|undefined} */
  let hide;
  /** @param {string} text */
  function tell(text) {
    status.hidden = false;
    status.textContent = text;
    clearTimeout(timer);
    timer = setTimeout(() => (status.hidden = true), 1200);
  }
  const locked = () => player.classList.contains("locked");
  const lock = button("Lock controls", "lock", () => {
    const on = player.classList.toggle("locked");
    lock.title = on ? "Unlock controls" : "Lock controls";
    lock.setAttribute("aria-label", lock.title);
    lock.setAttribute("aria-pressed", String(on));
    reveal();
  });
  const play = button("Play", "play", () => {
    if (video.paused) void video.play().catch(() => tell("Tap Play to retry"));
    else video.pause();
  });
  function state() {
    play.title = video.paused ? "Play" : "Pause";
    play.setAttribute("aria-label", play.title);
    play.replaceChildren(icon(video.paused ? "play" : "pause"));
    reveal();
  }
  /** @param {number} seconds */
  function jump(seconds) {
    if (!Number.isFinite(video.duration)) return;
    video.currentTime = Math.min(video.duration, Math.max(0, video.currentTime + seconds));
    tell(seconds > 0 ? "+10 s" : "−10 s");
  }
  const forward = button("Next episode", "after", next);
  const seek = h("input", {
    type: "range",
    min: "0",
    step: "0.1",
    value: "0",
    "aria-label": "Playback position",
  });
  const stamp = h("span");
  const bubble = h("span", { class: "bubble", hidden: true });
  function tick() {
    const duration = video.duration;
    seek.disabled = !Number.isFinite(duration) || duration <= 0;
    if (!bubble.hidden) return;
    seek.max = seek.disabled ? "0" : String(duration);
    seek.value = String(video.currentTime);
    stamp.textContent =
      clock(video.currentTime) + " / " + (seek.disabled ? "Live" : clock(duration));
    seek.setAttribute("aria-valuetext", stamp.textContent);
  }
  seek.addEventListener("input", () => {
    status.hidden = true;
    screen.classList.add("scrubbing");
    bubble.hidden = false;
    bubble.textContent = clock(seek.valueAsNumber);
    bubble.style.setProperty("--position", (100 * seek.valueAsNumber) / Number(seek.max) + "%");
    seek.setAttribute("aria-valuetext", bubble.textContent);
    clearTimeout(hide);
  });
  function endScrub() {
    if (bubble.hidden) return;
    screen.classList.remove("scrubbing");
    bubble.hidden = true;
    // The range's native change can follow pointerup. Do not overwrite its value first.
    requestAnimationFrame(tick);
    reveal();
  }
  seek.addEventListener("change", () => {
    video.currentTime = seek.valueAsNumber;
    endScrub();
  });
  // Releasing at the starting value may produce no change event.
  for (const event of ["pointerup", "pointercancel", "touchend", "touchcancel", "blur"])
    seek.addEventListener(event, endScrub);
  const system =
    /** @type {HTMLVideoElement & {webkitEnterFullscreen?:()=>void,webkitSetPresentationMode?:(mode:string)=>void,webkitSupportsPresentationMode?:(mode:string)=>boolean}} */ (
      video
    );
  const portrait = matchMedia("(orientation: portrait)");
  /** @param {boolean} on */
  function setSideways(on) {
    player.classList.toggle("sideways", on);
    player.scrollTop = 0;
    rotate.setAttribute("aria-pressed", String(on));
    rotate.title = on ? "Return to portrait" : "Watch sideways";
    rotate.setAttribute("aria-label", rotate.title);
    reveal();
  }
  const rotate = button("Watch sideways", "rotate", () =>
    setSideways(!player.classList.contains("sideways")),
  );
  rotate.setAttribute("aria-pressed", "false");
  const rotated = () => {
    rotate.hidden = !portrait.matches;
    if (!portrait.matches && player.classList.contains("sideways")) setSideways(false);
  };
  portrait.addEventListener("change", rotated);
  rotated();
  const full = button("Full screen", "expand", async () => {
    try {
      if (system.webkitEnterFullscreen) system.webkitEnterFullscreen();
      else if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      if (portrait.matches) setSideways(true);
      else tell("Full screen unavailable");
    }
  });
  document.addEventListener("fullscreenchange", () => {
    if (document.fullscreenElement) player.scrollTop = 0;
    full.title = document.fullscreenElement ? "Exit full screen" : "Full screen";
    full.setAttribute("aria-label", full.title);
    reveal();
  });
  const mini = button("Picture in picture", "mini", async () => {
    try {
      if (document.pictureInPictureEnabled) await video.requestPictureInPicture();
      else system.webkitSetPresentationMode?.("picture-in-picture");
    } catch {
      tell("Mini player unavailable");
    }
  });
  const more = button("Playback options", "settings", options);
  const bar = h(
    "div",
    { class: "transport" },
    h(
      "div",
      { class: "tools handle" },
      button("Close player", "back", dismiss),
      lock,
      mini,
      more,
      rotate,
      full,
    ),
    h(
      "div",
      { class: "transport-center" },
      button("Back 10 seconds", "rewind", () => jump(-10)),
      play,
      button("Forward 10 seconds", "advance", () => jump(10)),
      forward,
    ),
    h("div", { class: "timeline" }, h("div", {}, bubble, seek), stamp),
  );
  screen.append(bar, status);
  video.controls = false;
  video.tabIndex = -1;
  function sleep() {
    bar.classList.add("asleep");
    const focused = document.activeElement;
    if (
      !player.hidden &&
      !player.inert &&
      (!focused || focused === document.body || focused === player || bar.contains(focused))
    ) {
      video.focus({ preventScroll: true });
    }
  }
  function reveal() {
    clearTimeout(hide);
    bar.classList.remove("asleep");
    if (!video.paused || locked())
      hide = setTimeout(() => {
        const focused = document.activeElement;
        const keyboard =
          focused &&
          bar.contains(focused) &&
          (!CSS.supports("selector(:focus-visible)") || focused.matches(":focus-visible"));
        if (bubble.hidden && !keyboard) sleep();
      }, 3200);
  }
  let last = 0,
    side = 0;
  screen.addEventListener("click", (e) => {
    if (!(e.target instanceof Element) || e.target.closest("button,input,#cover,#skip")) return;
    const rect = screen.getBoundingClientRect();
    const at = player.classList.contains("sideways")
      ? (e.clientY - rect.top) / rect.height
      : (e.clientX - rect.left) / rect.width;
    const zone = at < 0.4 ? -1 : at > 0.6 ? 1 : 0;
    const time = performance.now();
    if (!locked() && zone && zone === side && time - last < 320) {
      jump(zone * 10);
      last = 0;
      reveal();
      return;
    }
    side = zone;
    last = time;
    if (bar.classList.contains("asleep")) reveal();
    else sleep();
  });
  for (const event of ["play", "pause", "ended"]) video.addEventListener(event, state);
  for (const event of ["timeupdate", "durationchange", "loadedmetadata"])
    video.addEventListener(event, tick);
  bar.addEventListener("focusin", reveal);
  bar.addEventListener("click", reveal);
  video.addEventListener("emptied", () => {
    if (player.classList.contains("sideways")) setSideways(false);
    player.classList.remove("locked");
    lock.title = "Lock controls";
    lock.setAttribute("aria-label", lock.title);
    lock.setAttribute("aria-pressed", "false");
    screen.classList.remove("scrubbing");
    bubble.hidden = status.hidden = true;
    last = 0;
    state();
  });
  return (/** @type {boolean} */ hasNext) => {
    forward.hidden = !hasNext;
    mini.hidden = !(
      document.pictureInPictureEnabled ||
      system.webkitSupportsPresentationMode?.("picture-in-picture")
    );
    full.hidden = !(system.webkitEnterFullscreen || document.fullscreenEnabled);
    tick();
  };
}

/** @type {{ before: (() => void) | null, after: (() => void) | null }} */
const trackButtons = { before: null, after: null };
document.addEventListener("kunai:previous", () => trackButtons.before?.());
document.addEventListener("kunai:next", () => trackButtons.after?.());

/**
 * What the phone's own previous and next buttons do. Left alone, they would
 * still lead to the series that played before this film.
 *
 * @param {(() => void) | null} before
 * @param {(() => void) | null} after
 */
export function neighbours(before, after) {
  trackButtons.before = before;
  trackButtons.after = after;
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.setActionHandler("previoustrack", before);
  navigator.mediaSession.setActionHandler("nexttrack", after);
}
