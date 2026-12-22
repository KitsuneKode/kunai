import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { letKannaOut } from "../lib/kanna/roam";

type PageEvent = { pointerType?: string; pageX?: number; pageY?: number };

/**
 * Just enough of a page to count what she takes from it. The real thing is
 * checked in Chrome; this is here so a forgotten listener fails in a second.
 */
class Target {
  readonly handlers = new Map<string, Set<(event: PageEvent) => void>>();
  addEventListener(type: string, run: (event: PageEvent) => void): void {
    held.listeners++;
    const known = this.handlers.get(type) ?? new Set();
    this.handlers.set(type, known.add(run));
  }
  removeEventListener(type: string, run: (event: PageEvent) => void): void {
    if (this.handlers.get(type)?.delete(run)) held.listeners--;
  }
  emit(type: string, event: PageEvent = {}): void {
    for (const run of this.handlers.get(type) ?? []) run(event);
  }
}

const held = { listeners: 0, observers: 0, nodes: 0, images: 0 };
const EDGE = { left: 100, right: 1100, top: 500, bottom: 800, width: 1000, height: 300 };

class Node extends Target {
  className = "";
  hidden = false;
  readonly dataset: Record<string, string> = {};
  readonly children: Node[] = [];
  readonly attributes = new Set<string>();
  readonly style = { setProperty: () => undefined, animation: "", transform: "", width: "" };
  offsetWidth = 0;
  constructor() {
    super();
    held.nodes++;
  }
  append(child: Node): void {
    this.children.push(child);
  }
  remove(): void {
    held.nodes -= this.count();
  }
  count(): number {
    return this.children.reduce((sum, child) => sum + child.count(), 1);
  }
  setAttribute(name: string): void {
    this.attributes.add(name);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  toggleAttribute(name: string, on: boolean): void {
    if (on) this.attributes.add(name);
    else this.attributes.delete(name);
  }
  animate(): void {}
  getAnimations(): readonly never[] {
    return [];
  }
  setPointerCapture(): void {}
  closest(): null {
    return null;
  }
  getBoundingClientRect(): typeof EDGE {
    return EDGE;
  }
}

class Picture extends Node {
  src = "";
  constructor() {
    super();
    held.images++;
  }
  decode(): Promise<void> {
    return Promise.resolve();
  }
}

class Observer {
  constructor() {
    held.observers++;
  }
  observe(): void {}
  disconnect(): void {
    held.observers--;
  }
}

/** Timers and frames on a clock the test turns. */
class Clock {
  now = 1_000_000;
  private next = 1;
  readonly waiting = new Map<number, { at: number; run: () => void }>();
  set = (run: () => void, ms = 0): number => {
    this.waiting.set(this.next, { at: this.now + ms, run });
    return this.next++;
  };
  clear = (id: number): void => void this.waiting.delete(id);
  run(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      const [due] = [...this.waiting].toSorted((a, b) => a[1].at - b[1].at);
      if (!due || due[1].at > end) break;
      this.waiting.delete(due[0]);
      this.now = Math.max(this.now, due[1].at);
      due[1].run();
    }
    this.now = end;
  }
}

const NAMES = [
  "window",
  "document",
  "Image",
  "IntersectionObserver",
  "ResizeObserver",
  "NodeFilter",
  "Element",
] as const;
const real = new Map<string, PropertyDescriptor | undefined>();
const realNow = Date.now;
let clock: Clock;
let page: Target & { hidden: boolean };
let view: Target;

beforeEach(() => {
  Object.assign(held, { listeners: 0, observers: 0, nodes: 0, images: 0 });
  clock = new Clock();
  const store = new Map<string, string>();
  view = Object.assign(new Target(), {
    matchMedia: () => ({ matches: false }),
    setTimeout: clock.set,
    clearTimeout: clock.clear,
    requestAnimationFrame: (run: () => void) => clock.set(run, 16),
    cancelAnimationFrame: clock.clear,
    scrollX: 0,
    scrollY: 0,
    innerHeight: 900,
    location: { pathname: "/" },
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
  });
  const edge = Object.assign(new Node(), { tagName: "FIGURE" });
  page = Object.assign(new Target(), {
    hidden: false,
    body: new Node(),
    documentElement: { clientWidth: 1200 },
    createElement: () => new Node(),
    createRange: () => ({}),
    createTreeWalker: () => ({ nextNode: () => null }),
    querySelectorAll: (query: string) => (query.includes("footer") ? [edge] : []),
  });
  held.nodes = 0;
  const fakes = [view, page, Picture, Observer, Observer, { SHOW_TEXT: 4 }, Node];
  for (const [index, name] of NAMES.entries()) {
    real.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value: fakes[index], configurable: true });
  }
  Date.now = () => clock.now;
});

afterEach(() => {
  Date.now = realNow;
  for (const name of NAMES) {
    const value = real.get(name);
    Reflect.deleteProperty(globalThis, name);
    if (value) Object.defineProperty(globalThis, name, value);
  }
});

const letOut = () => letKannaOut(document.body);

describe("Kanna on a page", () => {
  test("gives back every listener, timer, observer and element when she goes", () => {
    for (let visit = 0; visit < 2000; visit++) {
      const undo = letOut();
      clock.run(400);
      undo();
    }
    expect(held.nodes).toBe(0);
    expect(held.listeners).toBe(0);
    expect(held.observers).toBe(0);
    expect(clock.waiting.size).toBe(0);
  });

  test("an hour of company costs her no more than the first minute did", () => {
    const undo = letOut();
    const pester = (minutes: number) => {
      for (let second = 0; second < minutes * 60; second++) {
        view.emit("pointermove", { pointerType: "mouse", pageX: (second * 97) % 1200, pageY: 460 });
        if (second % 20 === 0) view.emit("scroll");
        if (second % 45 === 0) view.emit("kunai:copied");
        clock.run(1000);
      }
      return { ...held, waiting: clock.waiting.size };
    };
    pester(10);
    const early = pester(1);
    const late = pester(50);
    expect(late.listeners).toBe(early.listeners);
    expect(late.observers).toBe(early.observers);
    // One picture for each thing she can do, and never a second copy.
    expect(late.images).toBeLessThanOrEqual(21);
    expect(late.waiting).toBeLessThanOrEqual(1);
    undo();
    expect(held.listeners).toBe(0);
    expect(clock.waiting.size).toBe(0);
  });

  test("a hidden page has nothing of hers running", () => {
    const undo = letOut();
    clock.run(5000);
    page.hidden = true;
    page.emit("visibilitychange");
    expect(clock.waiting.size).toBe(0);
    page.hidden = false;
    page.emit("visibilitychange");
    expect(clock.waiting.size).toBe(1);
    undo();
  });
});
