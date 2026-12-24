/**
 * Kanna on a web page: one element, one loop, no framework.
 *
 * What she wants and where her feet are is decided in `@kunai/design/kanna`.
 * This file is her body: it draws the strip for what she is doing, tells her
 * about the page and the pointer, and gives back every listener when she goes.
 *
 * She is placed in page coordinates, so scrolling moves her with the edge she
 * stands on and costs nothing.
 */
import {
  keepKanna,
  type KannaAction,
  type KannaKeeper,
  type KannaState,
  type KannaView,
} from "@kunai/design/kanna";

import frames from "../kanna-frames.json";
import { bedtime, recall, remember } from "./bedtime";
import { findLedges } from "./ledges";

const SMALL_SCREEN = "(max-width: 640px)";
/** A finger or mouse that moved this far is carrying her, not petting her. */
const CARRY_PX = 6;
const HOLD_MS = 260;
/** After the page has been still this long she comes to where you are reading. */
const FOLLOW_MS = 1600;
const SETTLE_MS = 220;

type Undo = () => void;

function element(className: string, parent: Element): HTMLElement {
  const node = document.createElement("div");
  node.className = className;
  parent.append(node);
  return node;
}

/** One picture per strip, kept once loaded. The last good one stays up until then. */
function createSprite(host: HTMLElement) {
  const strips = new Map<KannaAction, HTMLImageElement>();
  const ready = new Set<HTMLImageElement>();
  let shown: HTMLImageElement | null = null;
  let wanted: KannaAction = "idle";

  function strip(action: KannaAction): HTMLImageElement {
    const known = strips.get(action);
    if (known) return known;
    const image = new Image();
    image.alt = "";
    image.draggable = false;
    // Drawn in the same frame it is shown in, or she blinks out between two strips.
    image.decoding = "sync";
    image.hidden = true;
    image.style.width = `${frames.actions[action].frames * 100}%`;
    image.src = `/brand/kanna/${action}.webp`;
    image.decode().then(
      () => {
        ready.add(image);
        reveal();
        return undefined;
      },
      // Taken off the page, or no such picture: the one she is wearing stays.
      () => undefined,
    );
    strips.set(action, image);
    host.append(image);
    return image;
  }

  function reveal(): void {
    const next = strips.get(wanted);
    if (!next || !ready.has(next) || next === shown) return;
    if (shown) shown.hidden = true;
    next.hidden = false;
    shown = next;
  }

  return {
    warm(actions: readonly KannaAction[]) {
      for (const action of actions) strip(action);
    },
    show(view: KannaView, again: boolean) {
      wanted = view.action;
      const image = strip(view.action);
      const clip = frames.actions[view.action];
      const last = -((clip.frames - 1) / clip.frames) * 100;
      if (view.moving) {
        image.style.animation = "none";
        image.style.transform = `translateX(${-(view.frame / clip.frames) * 100}%)`;
      } else {
        // The browser plays a resting strip by itself; her loop is not running.
        if (again) image.style.animation = "none";
        if (again) void image.offsetWidth;
        image.style.setProperty("--kanna-last", `${last}%`);
        image.style.transform = "";
        const seconds = clip.frames / clip.fps / Math.abs(view.rate);
        const way = view.rate < 0 ? "reverse" : "normal";
        image.style.animation = `kanna-strip ${seconds}s steps(${clip.frames}, jump-none) ${clip.loop ? "infinite" : "both"} ${way}`;
      }
      reveal();
    },
  };
}

/** Puts her on the page. Returns the way to take her off again. */
export function letKannaOut(parent: HTMLElement): Undo {
  const undo: Undo[] = [];
  const small = window.matchMedia(SMALL_SCREEN);
  const size = small.matches ? 52 : 76;

  const root = element("kanna", parent);
  root.setAttribute("aria-hidden", "true");
  root.toggleAttribute("data-away", true);
  root.style.setProperty("--kanna-size", `${size}px`);
  root.style.setProperty("--kanna-feet", `${frames.baseline / frames.frameSize}`);
  const body = element("kanna__body", root);
  const shadow = element("kanna__shadow", body);
  const lean = element("kanna__lean", body);
  const sprite = createSprite(element("kanna__sprite", lean));
  const heart = element("kanna__heart", body);
  const hand = element("kanna__hand", body);
  const bed = document.createElement("button");
  bed.type = "button";
  bed.tabIndex = -1;
  bed.className = "kanna__bed";
  bed.textContent = "Bed";
  body.append(bed);

  function listen<K extends keyof WindowEventMap>(
    target: EventTarget,
    type: K | (string & {}),
    run: (event: never) => void,
    options: AddEventListenerOptions = { passive: true },
  ): void {
    // SAFETY: `type` names the event, and each caller writes the class it brings.
    const handler = run as EventListener;
    target.addEventListener(type, handler, options);
    undo.push(() => target.removeEventListener(type, handler, options));
  }

  /** One timer with a name: starting it again replaces it, leaving stops it. */
  function timer(): (ms: number, run: () => void) => void {
    let id = 0;
    undo.push(() => window.clearTimeout(id));
    return (ms, run) => {
      window.clearTimeout(id);
      id = window.setTimeout(run, ms);
    };
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  let landed = Number.NEGATIVE_INFINITY;
  let drawn: { action: KannaAction; at: number } | null = null;

  function draw(view: KannaView, state: KannaState): void {
    const again = drawn?.action === view.action && drawn.at !== state.actionAt;
    drawn = { action: view.action, at: state.actionAt };
    body.style.transform = `translate3d(${view.x.toFixed(1)}px, ${view.y.toFixed(1)}px, 0)`;
    root.dataset.facing = view.facing === 1 ? "right" : "left";
    root.dataset.doing = view.action;
    const airborne = state.leap !== null || state.falling !== null || state.held;
    // In the air she may pass over a link. On her edge there is nothing under her.
    root.toggleAttribute("data-air", airborne && !state.held);
    // Until there is an edge for her she has no place, which would be the corner of the page.
    root.toggleAttribute("data-away", state.ledge === null && !airborne);
    root.toggleAttribute("data-held", state.held);
    sprite.show(view, again);
    if (state.leap) {
      const { from, to } = state.leap;
      const progress = Math.abs(view.x - from.x) / Math.max(1, Math.abs(to.x - from.x));
      const floor = from.y + (to.y - from.y) * Math.min(1, progress);
      shadow.style.transform = `translateY(${(floor - view.y).toFixed(1)}px) scale(${(1 - Math.min(0.6, Math.abs(floor - view.y) / (size * 4))).toFixed(2)})`;
    } else {
      shadow.style.transform = "";
    }
    if (state.landedAt !== landed && Number.isFinite(state.landedAt)) {
      landed = state.landedAt;
      lean.animate(
        [
          { transform: "scale(1.14, 0.82)" },
          { transform: "scale(0.97, 1.05)", offset: 0.6 },
          { transform: "none" },
        ],
        { duration: SETTLE_MS, easing: "ease-out" },
      );
    }
  }

  const keeper: KannaKeeper = keepKanna(
    {
      now: () => Date.now(),
      hour: () => new Date().getHours(),
      random: Math.random,
      frame(run) {
        const id = window.requestAnimationFrame(run);
        return () => window.cancelAnimationFrame(id);
      },
      after(ms, run) {
        const id = window.setTimeout(run, ms);
        return () => window.clearTimeout(id);
      },
      plays: () => true,
      draw,
    },
    { clips: frames.actions, size, memory: recall(window.localStorage) },
  );
  undo.push(() => keeper.stop());

  // ── The page around her ──────────────────────────────────────────────────

  const surveyLater = timer();
  const followLater = timer();
  let onScreen = false;

  function survey(): void {
    keeper.send({ type: "world", ledges: findLedges(size) });
    if (keeper.state().ledge === null) comeAlong();
  }

  /** Step onto an edge in view, away from the middle of what is being read. */
  function comeAlong(): void {
    if (document.hidden) return;
    const top = window.scrollY + size * 1.6;
    const bottom = window.scrollY + window.innerHeight - 12;
    const inView = keeper.state().ledges.filter((ledge) => ledge.y > top && ledge.y < bottom);
    const ledge = inView[Math.floor(Math.random() * inView.length)];
    if (!ledge) return;
    // An observer reports her arrival a moment later; she needs to be awake for it.
    onScreen = true;
    wait();
    const { spot } = keeper.state().memory;
    const at = spot?.ledge === ledge.id ? spot.at : Math.random() < 0.5 ? 0.12 : 0.88;
    keeper.send({
      type: "arrive",
      ledge: ledge.id,
      x: ledge.left + at * (ledge.right - ledge.left),
    });
  }

  function wait(): void {
    const seen = onScreen && !document.hidden;
    root.toggleAttribute("data-paused", !seen);
    if (seen) keeper.resume();
    else keeper.pause();
  }

  const watcher = new IntersectionObserver(([entry]) => {
    if (!entry || keeper.state().ledge === null) return;
    onScreen = entry.isIntersecting;
    wait();
    if (!onScreen) followLater(FOLLOW_MS, comeAlong);
  });
  watcher.observe(hand);
  const measurer = new ResizeObserver(() => surveyLater(250, survey));
  measurer.observe(document.body);
  undo.push(
    () => watcher.disconnect(),
    () => measurer.disconnect(),
  );

  listen(window, "kunai:page", () => surveyLater(400, survey));
  listen(document, "visibilitychange", wait);
  listen(window, "scroll", () => {
    if (!onScreen) followLater(FOLLOW_MS, comeAlong);
    else keeper.send({ type: "input" });
  });
  listen(window, "pagehide", () => remember(window.localStorage, keeper.state().memory));

  // ── What the person does ─────────────────────────────────────────────────

  listen(window, "pointermove", (event: PointerEvent) => {
    if (event.pointerType === "touch" || !onScreen || grip) return;
    keeper.send({ type: "pointer", x: event.pageX, y: event.pageY });
  });
  listen(document, "focusin", (event: FocusEvent) => {
    if (!onScreen || !(event.target instanceof Element)) return;
    if (!event.target.matches(":focus-visible")) return;
    const box = event.target.getBoundingClientRect();
    keeper.send({
      type: "focus",
      x: box.left + window.scrollX + box.width / 2,
      y: box.top + window.scrollY + box.height / 2,
    });
  });
  listen(window, "kunai:copied", () => {
    if (onScreen) keeper.send({ type: "cheer" });
  });

  function pet(): void {
    keeper.send({ type: "pet" });
    remember(window.localStorage, keeper.state().memory);
    heart.getAnimations().forEach((running) => running.cancel());
    heart.animate(
      [
        { opacity: 0, transform: "translateY(0) scale(0.6)" },
        { opacity: 1, transform: "translateY(-10px) scale(1)", offset: 0.3 },
        { opacity: 0, transform: "translateY(-26px) scale(0.9)" },
      ],
      { duration: 900, easing: "ease-out" },
    );
    root.setAttribute("data-near", "");
    calmDown(3200, () => root.removeAttribute("data-near"));
  }

  const calmDown = timer();
  const holdOn = timer();
  let grip: { id: number; x: number; y: number; carried: boolean } | null = null;

  function lift(x: number, y: number): void {
    if (!grip) return;
    if (!grip.carried) keeper.send({ type: "grab" });
    grip.carried = true;
    // Held inside the page, or carrying her past its side would make it scroll.
    const side = size / 2;
    const inside = Math.min(Math.max(x, side), document.documentElement.clientWidth - side);
    keeper.send({ type: "drag", x: inside, y: y + size * 0.62 });
  }

  function letGo(petted: boolean): void {
    holdOn(0, () => {});
    const { carried } = grip ?? { carried: false };
    grip = null;
    if (carried) {
      keeper.send({ type: "drop" });
      remember(window.localStorage, keeper.state().memory);
    } else if (petted) pet();
  }

  listen(hand, "pointerdown", (event: PointerEvent) => {
    if (event.button !== 0) return;
    grip = { id: event.pointerId, x: event.pageX, y: event.pageY, carried: false };
    hand.setPointerCapture(event.pointerId);
    if (event.pointerType === "touch") holdOn(HOLD_MS, () => lift(event.pageX, event.pageY));
  });
  listen(hand, "pointermove", (event: PointerEvent) => {
    if (grip?.id !== event.pointerId) return;
    const moved = Math.hypot(event.pageX - grip.x, event.pageY - grip.y) > CARRY_PX;
    if (grip.carried || (moved && event.pointerType !== "touch")) lift(event.pageX, event.pageY);
    // A finger that slides across her is stroking her, not picking her up.
    else if (moved) letGo(true);
  });
  listen(hand, "pointerup", (event: PointerEvent) => {
    if (grip?.id === event.pointerId) letGo(true);
  });
  listen(hand, "pointercancel", () => letGo(false));
  listen(
    hand,
    "touchmove",
    (event: TouchEvent) => {
      if (grip?.carried) event.preventDefault();
    },
    { passive: false },
  );
  listen(hand, "contextmenu", (event: Event) => event.preventDefault(), {});
  listen(bed, "click", () => bedtime.set(true));

  sprite.warm(["peek", "pounce", "tilt", "sit", "idle"]);
  survey();
  // The rest of what she needs to get about, once her entrance has loaded.
  timer()(2500, () => sprite.warm(["walk", "run", "sniff", "happy", "look-left", "look-right"]));

  return () => {
    remember(window.localStorage, keeper.state().memory);
    for (const done of undo.splice(0)) done();
    root.remove();
  };
}
