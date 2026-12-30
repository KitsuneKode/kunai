/** Inline video controls. The system still owns fullscreen video and picture in picture. */
import { dismiss } from "./layers.js";
import { clock, h, icon } from "./parts.js";

/**
 * @param {HTMLVideoElement} video
 * @param {HTMLElement} player
 * @param {HTMLElement} screen
 * @param {()=>void} options
 * @param {()=>void} next
 * @param {()=>void} picture
 */
export function controls(video, player, screen, options, next, picture) {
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
  const quality = h(
    "button",
    { type: "button", class: "quality", "aria-label": "Quality", click: picture },
    "Quality",
  );
  function showQuality() {
    quality.textContent = video.videoHeight ? video.videoHeight + "p" : "Quality";
  }
  video.addEventListener("resize", showQuality);
  video.addEventListener("loadedmetadata", showQuality);
  video.addEventListener("emptied", showQuality);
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
    /** @type {HTMLVideoElement & {webkitEnterFullscreen?:()=>void, webkitSupportsFullscreen?:boolean, webkitDisplayingFullscreen?:boolean, webkitExitFullscreen?:()=>void, webkitSetPresentationMode?:(mode:string)=>void,webkitSupportsPresentationMode?:(mode:string)=>boolean}} */ (
      video
    );
  const portrait = matchMedia("(orientation: portrait)");
  const phoneLandscape = matchMedia(
    "(orientation: landscape) and (pointer: coarse), (orientation: landscape) and (max-height: 480px)",
  );
  let sideways = false;
  let details = false;
  let nativeFull = false;
  const rotate = button("Watch sideways", "rotate", () => {
    if (portrait.matches) sideways = !sideways;
    else details = !details;
    layout();
  });
  const fill = button("Fill screen", "fill", () => {
    const crop = player.classList.toggle("fill");
    fitLabel();
    tell(crop ? "Fill · edges cropped" : "Fit · full picture");
  });
  function fitLabel() {
    const crop = player.classList.contains("fill");
    fill.title = crop ? "Fit video" : "Fill screen";
    fill.setAttribute("aria-label", fill.title);
    fill.setAttribute("aria-pressed", String(crop));
    fill.replaceChildren(icon(crop ? "fit" : "fill"));
  }

  // WebKit video fullscreen belongs to iOS. Ask only inside the tap. If the
  // host declines it, the in-app view still has controls, audio and subtitles.
  const full = button("Full screen", "expand", async () => {
    try {
      if (document.fullscreenElement) return await document.exitFullscreen();
      if (nativeFull || system.webkitDisplayingFullscreen) return system.webkitExitFullscreen?.();
      if (system.webkitEnterFullscreen && system.webkitSupportsFullscreen !== false)
        return system.webkitEnterFullscreen();
      if (document.fullscreenEnabled) return await document.documentElement.requestFullscreen();
    } catch {
      // A WebView can expose the method but refuse the presentation.
    }
    if (player.hidden) return;
    if (portrait.matches && !sideways) sideways = true;
    else if (phoneLandscape.matches && details) details = false;
    else tell("System full screen unavailable");
    layout();
  });
  function layout() {
    const landscape = phoneLandscape.matches;
    const wide = sideways || (landscape && !details);
    const systemFull = Boolean(
      nativeFull || system.webkitDisplayingFullscreen || document.fullscreenElement,
    );
    player.classList.toggle("sideways", sideways);
    player.classList.toggle("cinema", wide);
    if (wide || systemFull) player.scrollTop = 0;
    rotate.hidden = systemFull || !(portrait.matches || landscape);
    rotate.title = portrait.matches
      ? sideways
        ? "Return to portrait"
        : "Watch sideways"
      : details
        ? "Watch full window"
        : "Show details";
    rotate.replaceChildren(icon(portrait.matches ? "rotate" : details ? "expand" : "list"));
    rotate.setAttribute("aria-label", rotate.title);
    rotate.setAttribute("aria-pressed", String(wide));
    fill.hidden = !(wide || document.fullscreenElement);
    fitLabel();
    full.hidden = !systemFull && !(system.webkitEnterFullscreen || document.fullscreenEnabled);
    full.title = systemFull ? "Exit full screen" : "Full screen";
    full.setAttribute("aria-label", full.title);
    reveal();
  }
  const rotated = () => {
    if (!portrait.matches) sideways = false;
    details = false;
    layout();
  };
  portrait.addEventListener("change", rotated);
  phoneLandscape.addEventListener("change", rotated);
  document.addEventListener("fullscreenchange", layout);
  video.addEventListener("webkitbeginfullscreen", () => {
    nativeFull = true;
    layout();
  });
  video.addEventListener("webkitendfullscreen", () => {
    nativeFull = false;
    layout();
  });
  const mini = button("Picture in picture", "mini", async () => {
    try {
      if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
      else if (document.pictureInPictureEnabled) await video.requestPictureInPicture();
      else system.webkitSetPresentationMode?.("picture-in-picture");
    } catch {
      tell("Mini player unavailable");
    }
  });
  const more = button("Playback options", "settings", options);
  more.title = "Audio, subtitles and playback options";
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
      fill,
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
    h("div", { class: "timeline" }, h("div", {}, bubble, seek), stamp, quality),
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
    if ((!video.paused && video.readyState >= 2) || locked())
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
    // A button can replace its icon before this tap bubbles to the player.
    if (
      e
        .composedPath()
        .some((node) => node instanceof Element && node.matches("button,input,#cover,#skip"))
    )
      return;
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
  for (const event of ["play", "playing", "pause", "ended"]) video.addEventListener(event, state);
  for (const event of ["timeupdate", "durationchange", "loadedmetadata"])
    video.addEventListener(event, tick);
  bar.addEventListener("focusin", reveal);
  bar.addEventListener("click", reveal);
  video.addEventListener("emptied", () => {
    player.classList.remove("locked");
    lock.title = "Lock controls";
    lock.setAttribute("aria-label", lock.title);
    lock.setAttribute("aria-pressed", "false");
    screen.classList.remove("scrubbing");
    bubble.hidden = status.hidden = true;
    last = 0;
    state();
  });
  function reset() {
    sideways = details = nativeFull = false;
    player.classList.remove("fill");
    layout();
  }
  function refresh(/** @type {boolean} */ hasNext) {
    forward.hidden = !hasNext;
    mini.hidden = !(
      document.pictureInPictureEnabled ||
      system.webkitSupportsPresentationMode?.("picture-in-picture")
    );
    layout();
    tick();
  }
  return { refresh, reset };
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
  action("previoustrack", before);
  action("nexttrack", after);
}

/** iOS supports different subsets of actions in different hosts.
 * @param {MediaSessionAction} name
 * @param {MediaSessionActionHandler|null} handler
 */
function action(name, handler) {
  try {
    navigator.mediaSession.setActionHandler(name, handler);
  } catch {
    // The system player still handles its own controls.
  }
}

/** @param {HTMLVideoElement} video @param {import("../phone-types").PhonePlay} [play] */
export function lockScreen(video, play) {
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = play
      ? new MediaMetadata({
          title: play.detail ? `${play.title}, ${play.detail}` : play.title,
          artist: "Kunai",
          artwork: play.poster ? [{ src: play.poster }] : [],
        })
      : null;
  } catch {
    // Unavailable metadata or artwork must not prevent playback.
  }
  const seekTo = (/** @type {number} */ at) => {
    if (Number.isFinite(video.duration))
      video.currentTime = Math.max(0, Math.min(at, video.duration));
  };
  action("play", play ? () => void video.play().catch(() => {}) : null);
  action("pause", play ? () => video.pause() : null);
  action("seekto", play ? ({ seekTime }) => seekTo(seekTime ?? video.currentTime) : null);
  action(
    "seekbackward",
    play ? ({ seekOffset }) => seekTo(video.currentTime - (seekOffset ?? 10)) : null,
  );
  action(
    "seekforward",
    play ? ({ seekOffset }) => seekTo(video.currentTime + (seekOffset ?? 10)) : null,
  );
}
