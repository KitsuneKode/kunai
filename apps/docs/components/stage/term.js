import { Art, foxImage, stageFont } from "./art";

// A terminal drawn on a real cell grid. Text sits in cells, pictures cover whole cells,
// and large type is the Kitty text-sizing protocol (OSC 66). With pictures off, the same
// screens fall back to half blocks or plain text, exactly as they would in a real terminal.
const THEMES = {
  sumi: {
    name: "Sumi",
    bg: "#0f0e0d",
    surface: "#1b1a18",
    raised: "#2a2826",
    line: "#403d39",
    text: "#f5f3ee",
    soft: "#cfcac1",
    dim: "#a39d93",
    accent: "#ff8fb0",
    on: "#2a0a15",
    ok: "#7fd6a4",
    warn: "#f2b04e",
    bad: "#ff8f85",
    anime: "#dd96f3",
    series: "#5cd0cd",
    movie: "#ecca62",
    youtube: "#86b8ff",
  },
  paper: {
    name: "Paper",
    bg: "#f5f3ee",
    surface: "#eae6dd",
    raised: "#ddd7ca",
    line: "#b9b1a1",
    text: "#1a1816",
    soft: "#3f3a34",
    dim: "#5c554b",
    accent: "#b01e56",
    on: "#ffffff",
    ok: "#0f6b40",
    warn: "#855000",
    bad: "#b3261e",
    anime: "#7c2fa0",
    series: "#0b6664",
    movie: "#735600",
    youtube: "#1d57b0",
  },
  yours: {
    name: "Your terminal",
    bg: "#1d2433",
    surface: "#27304450",
    raised: "#34405a",
    line: "#4d5b7a",
    text: "#e6ebf5",
    soft: "#c3cce0",
    dim: "#a8b3cd",
    accent: "#f7a8c4",
    on: "#2b1020",
    ok: "#a3d9a5",
    warn: "#ebcb8b",
    bad: "#f0948f",
    anime: "#d3a6f0",
    series: "#88d0d6",
    movie: "#ebcb8b",
    youtube: "#90b8f0",
  },
};
THEMES.yours.surface = "#273044";
const KIND = { anime: "Anime", series: "Series", movie: "Film", youtube: "YouTube" };
let FONT = "ui-monospace, monospace";
const SHELF = [
  [
    "Continue",
    [
      ["lantern", 4, 0.62, 9],
      ["bus", 6, 0.31, 34],
      ["orbit", 0, 0.48, 58],
    ],
  ],
  [
    "New",
    [
      ["snow", 7, 0, 24],
      ["cedar", 3, 0, 47],
      ["moth", 5, 0, 24],
    ],
  ],
  [
    "Saved",
    [
      ["salt", 0, 0, 141],
      ["bridge", 0, 0, 18],
    ],
  ],
];
const OFFLINE = [
  ["lantern", 5, 0, 24],
  ["lantern", 4, 0.62, 9],
  ["orbit", 0, 0.48, 58],
];
const EPS = [
  "The Sea Gives Back",
  "A Boat Without Oars",
  "Nine Lamps",
  "What the Tide Kept",
  "Brother",
  "Low Water",
  "The Keeper",
  "Salt in the Wick",
  "Second Moon",
  "Names in Paper",
  "The Long Row Home",
  "Morning",
];
/** One day per row of the calendar: what airs, and whether it is out yet. */
const DAYS = [
  [
    "Today",
    [
      ["lantern", 10, "19:30", 1],
      ["cedar", 4, "22:00", 0],
    ],
  ],
  ["Tomorrow", [["snow", 8, "18:00", 0]]],
  [
    "Friday",
    [
      ["moth", 6, "20:00", 0],
      ["bus", 8, "21:00", 0],
    ],
  ],
];
const QUEUE = [
  ["lantern", 5, "24 min"],
  ["lantern", 6, "24 min"],
  ["orbit", 0, "1 h 52 min"],
  ["bridge", 0, "18 min"],
];
const CMDS = [
  ["home", "Home", "home"],
  ["calendar", "New episodes, day by day", "calendar"],
  ["queue", "What plays next", "queue"],
  ["downloads", "Downloads", "down"],
  ["languages", "Audio and subtitles", "after"],
  ["privacy", "Sharing settings", "consent"],
  ["library", "What you downloaded", "offline"],
  ["sync", "AniList and TMDB", "sync"],
  ["start", "Opening screen", "open"],
];
const wide = (c) =>
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60]/.test(c)
    ? 2
    : 1;
const len = (s) => [...String(s)].reduce((n, c) => n + wide(c), 0);
const cutTo = (s, m) => {
  if (len(s) <= m) return s;
  let o = "",
    n = 0;
  for (const c of s) {
    if (n + wide(c) > m - 1) break;
    o += c;
    n += wide(c);
  }
  return o.trimEnd() + "…";
};
const wrap = (s, m) => {
  const L = [""];
  for (const w of s.split(" ")) {
    if (len(L.at(-1)) + len(w) + 1 > m && L.at(-1)) L.push(w);
    else L[L.length - 1] += (L.at(-1) ? " " : "") + w;
  }
  return L;
};
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 4);

export class Term {
  constructor(canvas, o = {}) {
    Object.assign(
      this,
      {
        canvas,
        cols: 120,
        rows: 34,
        tier: "kitty",
        theme: "sumi",
        still: false,
        onview: null,
        say: null,
      },
      o,
    );
    FONT = `${stageFont("mono")}, "M PLUS 1 Code", "Noto Sans Mono", ui-monospace, monospace`;
    this.abort = new AbortController();
    this.watchers = [];
    this.calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.s = {
      v: "home",
      q: "",
      lane: 0,
      sel: 0,
      row: 0,
      id: "lantern",
      ep: 1,
      pos: 0,
      t0: 0,
      paused: false,
      asked: false,
      kept: "",
      cmd: false,
      dsel: 0,
      pick: -1,
      queue: [...QUEUE],
      synced: [0, 0],
    };
    this.cut = null;
    this.last = 0;
    this.ctx = canvas.getContext("2d");
    if (!this.still) {
      canvas.tabIndex = 0;
      canvas.addEventListener(
        "keydown",
        (e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          if (this.key(e.key)) e.preventDefault();
        },
        { signal: this.abort.signal },
      );
      this.pointer(canvas);
      canvas.addEventListener("focus", () => this.draw(), { signal: this.abort.signal });
      canvas.addEventListener("blur", () => this.draw(), { signal: this.abort.signal });
      this.seen = true;
      const seen = new IntersectionObserver(([e]) => {
        this.seen = e.isIntersecting;
        if (this.seen) this.run();
      });
      seen.observe(canvas);
      this.watchers.push(seen);
    }
    const sized = new ResizeObserver(() => this.draw());
    sized.observe(canvas.parentElement);
    this.watchers.push(sized);
  }
  destroy() {
    this.seen = false;
    this.abort.abort();
    for (const watcher of this.watchers) watcher.disconnect();
    clearTimeout(this.timer);
    clearTimeout(this.hold);
    clearTimeout(this.raf);
    cancelAnimationFrame(this.raf);
    this.inp?.remove();
  }
  // Mouse: hover chooses, click plays, wheel moves, timeline drags. Touch: tap chooses, tap again plays, swipe moves.
  pointer(c) {
    let d = null,
      wheel = 0;
    const seek = (e) => {
      const b = c.getBoundingClientRect(),
        W = this.cols,
        p = (((e.clientX - b.left) / b.width) * W - this.px) / (W - 2 * this.px);
      this.s.pos = Math.min(1415, Math.max(0, p * 1420));
      this.s.seek = performance.now();
      this.run();
    };
    c.addEventListener(
      "pointerdown",
      (e) => {
        if (this.cut) this.cut = null;
        const h = this.at(e);
        d = { x: e.clientX, y: e.clientY, n: 0, h, touch: e.pointerType !== "mouse" };
        if (h?.drag) {
          d.seek = 1;
          c.setPointerCapture(e.pointerId);
          seek(e);
        }
      },
      { signal: this.abort.signal },
    );
    c.addEventListener(
      "pointermove",
      (e) => {
        if (d?.seek) return seek(e);
        if (d?.touch) {
          const n = Math.trunc((d.x - e.clientX) / 52);
          while (d.n !== n && Math.abs(e.clientX - d.x) > Math.abs(e.clientY - d.y)) {
            const f = n > d.n;
            d.n += f ? 1 : -1;
            this.key(f ? "ArrowRight" : "ArrowLeft");
          }
          return;
        }
        const h = this.at(e);
        c.style.cursor = h ? "pointer" : "default";
        if (h?.over && (e.movementX || e.movementY)) h.over();
      },
      { signal: this.abort.signal },
    );
    c.addEventListener(
      "pointercancel",
      () => {
        d = null;
      },
      { signal: this.abort.signal },
    );
    c.addEventListener(
      "click",
      (e) => {
        const was = d;
        d = null;
        c.focus({ preventScroll: true });
        if (was?.seek || was?.n) return;
        const h = this.at(e);
        if (h) h.f();
      },
      { signal: this.abort.signal },
    );
    c.addEventListener(
      "wheel",
      (e) => {
        if (document.activeElement !== c || this.s.v === "playing") return;
        const side = this.s.v === "home" || this.s.v === "offline" || this.s.v === "title",
          v = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY,
          k = side ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"],
          was = [this.s.sel, this.s.ep, this.s.dsel].join();
        wheel += v;
        if (Math.abs(wheel) < 50) return void (this.moved && e.preventDefault());
        this.key(k[wheel > 0 ? 1 : 0]);
        wheel = 0;
        this.moved = was !== [this.s.sel, this.s.ep, this.s.dsel].join();
        if (this.moved) e.preventDefault(); // at the end of a list the page scrolls on
      },
      { passive: false, signal: this.abort.signal },
    );
    if (matchMedia("(pointer: coarse)").matches) {
      // a real field over the search line, so phones show their keyboard
      const i = (this.inp = document.createElement("input"));
      Object.assign(i, {
        type: "search",
        enterKeyHint: "search",
        autocomplete: "off",
        autocapitalize: "none",
        spellcheck: false,
      });
      i.setAttribute("aria-label", "Search for a title");
      i.style.cssText =
        "position:absolute;left:0;width:100%;height:48px;opacity:0;font-size:16px;border:0;padding:0 16px;background:none";
      c.parentElement.style.position = "relative";
      c.after(i);
      i.addEventListener("input", () => {
        const q = i.value;
        if (q && this.s.v !== "search" && q[0] !== "/") this.go("search");
        this.s.q = q;
        this.s.cmd = q[0] === "/";
        this.s.sel = 0;
        this.draw();
      });
      i.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          i.blur();
          i.value = "";
          this.key("Enter");
        } else if (e.key.startsWith("Arrow")) {
          e.preventDefault();
          this.key(e.key);
        }
      });
      i.addEventListener("focus", () => {
        i.value = this.s.q;
      });
    }
  }
  warm() {
    // paint the pictures next to the highlight before they are asked for
    if (this.still || this.tier === "text") return;
    const s = this.s,
      L =
        s.v === "search"
          ? this.found()
          : s.v === "home"
            ? [
                ...SHELF[s.row][1],
                SHELF[Math.min(2, s.row + 1)][1][0],
                SHELF[Math.max(0, s.row - 1)][1][0],
              ].map((x) => Art.by[x[0]])
            : [],
      base = this.imgs.find((i) => i.scrim);
    if (!base) return;
    const todo = L.map((t) => ({ ...base, a: t.id }));
    const step = (d) => {
      while (todo.length && (d.timeRemaining?.() ?? 9) > 6) {
        const i = todo.shift();
        this.prep(i, i.w * this.cw, i.h * this.ch);
      }
      if (todo.length) this.wid = idle(step);
    };
    const idle = window.requestIdleCallback || ((f) => setTimeout(() => f({}), 60));
    (window.cancelIdleCallback || clearTimeout)(this.wid);
    this.wid = idle(step);
  }
  at(e) {
    const b = this.canvas.getBoundingClientRect(),
      x = ((e.clientX - b.left) / b.width) * this.cols,
      y = ((e.clientY - b.top) / b.height) * this.rows;
    const h = this.hits?.findLast(
      (hit) => x >= hit.x && x < hit.x + hit.w && y >= hit.y && y < hit.y + hit.h,
    );
    if (h || e.pointerType !== "touch") return h;
    const px = b.width / this.cols,
      py = b.height / this.rows;
    let best,
      D = 22;
    for (const hit of this.hits || []) {
      const d = Math.hypot(
        Math.max(hit.x - x, 0, x - hit.x - hit.w) * px,
        Math.max(hit.y - y, 0, y - hit.y - hit.h) * py,
      );
      if (d < D) {
        D = d;
        best = hit;
      }
    }
    return best;
  }
  fresh() {
    this.pc = this.bc = null;
    this.draw();
  }
  set(o) {
    Object.assign(this, o);
    this.draw();
  }
  go(v, o = {}) {
    clearTimeout(this.timer);
    const p = this.s.v;
    Object.assign(
      this.s,
      { v, t0: performance.now(), q: "", cmd: false, sel: 0, dsel: 0, pick: -1, paused: false },
      o,
    );
    this.did = {};
    if (!this.calm && !this.still) {
      if (v === "open") this.cut = { t0: performance.now(), d: 1150, art: null };
      if (v === "playing" && p === "finding")
        this.cut = { t0: performance.now(), d: 620, art: this.s.id };
    }
    this.onview?.(v);
    this.run();
  }
  // ---- keys ----
  key(k) {
    const s = this.s,
      v = s.v,
      print = k.length === 1,
      up = k === "ArrowUp" || k === "ArrowLeft",
      dn = k === "ArrowDown" || k === "ArrowRight";
    if (this.cut) this.cut = null;
    if (this.inp && this.inp.value && this.s.v !== "search") this.inp.value = "";
    if (s.cmd) {
      const L = this.cmds();
      if (k === "Escape") {
        s.cmd = false;
        s.q = "";
      } else if (k === "Backspace") {
        s.q = s.q.slice(0, -1);
        if (!s.q) s.cmd = false;
      } else if (up || dn) s.sel = (s.sel + (dn ? 1 : -1) + L.length) % Math.max(1, L.length);
      else if (k === "Enter" && L[s.sel]) return (this.go(L[s.sel][2]), true);
      else if (print) {
        s.q += k;
        s.sel = 0;
      } else return false;
      this.draw();
      return true;
    }
    if (k === "/" && !s.q) {
      s.cmd = true;
      s.q = "/";
      s.sel = 0;
      this.draw();
      return true;
    }
    if (v === "playing") {
      if (k === "ArrowLeft" || k === "ArrowRight") {
        s.pos = Math.min(1419, Math.max(0, s.pos + (k === "ArrowRight" ? 30 : -30)));
        s.seek = performance.now();
      } else if (k === " ") s.paused = !s.paused;
      else if (k === "Enter") {
        if (s.pos >= 88 && s.pos < 178) s.pos = 178;
        else if (s.pos > 1290) return (this.go("after"), true);
      } else if (k === "n") return (this.go("after"), true);
      else if (k === "o") return (this.go("finding"), true);
      else if (k === "Escape" || k === "q") return (this.go("home"), true);
      else return false;
      this.run();
      return true;
    }
    if (v === "after") {
      if (k === "Enter") return (this.play(s.id, s.ep + 1), true);
      if (k === "s" || k === "Escape")
        return (this.go(s.asked ? "home" : "consent", { asked: true }), true);
      if (k === "y") s.kept = "yes";
      else if (k === "l") s.kept = "later";
      else return false;
      this.run();
      return true;
    }
    if (v === "consent") {
      if (k === "y" || k === "n" || k === "Escape") {
        s.pick = k === "y" ? 1 : 0;
        this.draw();
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.go("home"), 1100);
        return true;
      }
      return false;
    }
    if (v === "nompv") {
      if (k === "Enter") return (this.go("open"), true);
      if (k === "c") {
        navigator.clipboard?.writeText("sudo pacman -S mpv").catch(() => {});
        s.pick = 1;
        this.draw();
        return true;
      }
      return k === "Escape" && (this.go("open"), true);
    }
    if (v === "failed") {
      if (k === "Enter") return (this.play(s.id, s.ep), true);
      if (k === "e") return (this.go("title", { id: s.id, ep: Math.max(1, s.ep - 1) }), true);
      if (k === "v") return (this.play(s.id, s.ep), true);
      return k === "Escape" && (this.go("home"), true);
    }
    if (print && !(k === " " && !s.q)) {
      if (v !== "search") {
        this.go("search", { q: k, lane: 0 });
      } else {
        s.q += k;
        s.sel = 0;
        this.draw();
      }
      return true;
    }
    if (v === "search") {
      const L = this.found();
      if (k === "Backspace") {
        s.q = s.q.slice(0, -1);
        s.sel = 0;
      } else if (k === "Escape") return (this.go("home"), true);
      else if (k === "Tab") {
        s.lane = (s.lane + 1) % 5;
        s.sel = 0;
      } else if (k === "ArrowUp") s.sel = Math.max(0, s.sel - 1);
      else if (k === "ArrowDown") s.sel = Math.min(L.length - 1, s.sel + 1);
      else if (k === "ArrowRight" && L[s.sel])
        return (this.go("title", { id: L[s.sel].id, ep: 1 }), true);
      else if (k === "Enter" && L[s.sel]) return (this.play(L[s.sel].id, 1), true);
      else return false;
      this.draw();
      return true;
    }
    if (v === "home" || v === "offline") {
      const off = v === "offline",
        R = off ? OFFLINE : SHELF[s.row][1];
      if (off && (k === "ArrowUp" || k === "ArrowDown")) return true;
      if (k === "ArrowUp") {
        s.row = Math.max(0, s.row - 1);
        s.sel = 0;
      } else if (k === "ArrowDown") {
        s.row = Math.min(2, s.row + 1);
        s.sel = 0;
      } else if (k === "ArrowLeft") s.sel = Math.max(0, s.sel - 1);
      else if (k === "ArrowRight") s.sel = Math.min(R.length - 1, s.sel + 1);
      else if (k === "Enter") {
        const [id, e, p] = R[s.sel];
        return (this.play(id, e || 1, p), true);
      } else if (k === " ")
        return (this.go("title", { id: R[s.sel][0], ep: R[s.sel][1] || 1 }), true);
      else return false;
      this.draw();
      return true;
    }
    if (v === "title") {
      const n = 12;
      if (up) s.ep = Math.max(1, s.ep - 1);
      else if (dn) s.ep = Math.min(n, s.ep + 1);
      else if (k === "Enter") return (this.play(s.id, s.ep), true);
      else if (k === "Escape") return (this.go("home"), true);
      else return false;
      this.draw();
      return true;
    }
    if (v === "down") {
      if (k === "ArrowUp") s.dsel = Math.max(0, s.dsel - 1);
      else if (k === "ArrowDown") s.dsel = Math.min(4, s.dsel + 1);
      else if (k === "Enter")
        return (this.play(this.dl()[s.dsel][0], this.dl()[s.dsel][1] || 1), true);
      else if (k === "Escape") return (this.go("home"), true);
      else return false;
      this.draw();
      return true;
    }
    if (v === "calendar" || v === "queue" || v === "sync") {
      const L = v === "calendar" ? DAYS.flatMap((d) => d[1]) : v === "queue" ? s.queue : [0, 1];
      if (k === "Escape") return (this.go("home"), true);
      if (up) s.dsel = Math.max(0, s.dsel - 1);
      else if (dn) s.dsel = Math.min(L.length - 1, s.dsel + 1);
      else if (k === "Enter" && v === "sync") s.synced[s.dsel] = s.synced[s.dsel] ? 0 : 1;
      else if (k === "Enter" && L[s.dsel]) {
        const [id, ep, , out] = L[s.dsel];
        if (v === "calendar" && !out) return (this.go("title", { id, ep }), true);
        return (this.play(id, ep || 1), true);
      } else if (k === "Backspace" && v === "queue") {
        s.queue.splice(s.dsel, 1);
        s.dsel = Math.max(0, Math.min(s.dsel, s.queue.length - 1));
      } else return false;
      this.draw();
      return true;
    }
    if (v === "finding" && k === "Escape") return (this.go("home"), true);
    if (v === "open") {
      if (k === "Enter") return (this.go("search", { q: "lantern" }), true);
      if (up || dn) return (this.go("home"), true);
    }
    return false;
  }
  play(id, ep, p = 0) {
    this.go("finding", { id, ep: Math.min(12, ep), pos: p * 1420 });
  }
  /** One line of a list: marked when chosen, clicked to choose, clicked again to act. */
  line(i, y, h, on, paint) {
    const x = this.px,
      w = this.cols - 2 * x,
      g = on ? this.k.raised : undefined;
    if (on) {
      this.fill(x - 1, y, w + 2, h, g);
      for (let j = 0; j < h; j++) this.put(x - 1, y + j, "▌", { fg: this.k.accent, bg: g });
    }
    paint(x + 1, g);
    const choose = () => {
      if (this.s.dsel === i) return;
      this.s.dsel = i;
      this.draw();
    };
    this.hit(x - 1, y, w + 2, h, () => (on ? this.key("Enter") : choose()), choose);
  }
  cmds() {
    const q = this.s.q.slice(1).toLowerCase();
    return CMDS.filter((c) => c[0].startsWith(q));
  }
  found() {
    const s = this.s,
      q = s.q.trim().toLowerCase(),
      lane = ["", "anime", "series", "movie", "youtube"][s.lane];
    return Art.T.filter(
      (x) =>
        (!lane || x.k === lane) &&
        (!q || `${x.t} ${x.jp || ""} ${x.g} ${KIND[x.k]}`.toLowerCase().includes(q)),
    ).sort((a, b) => b.t.toLowerCase().startsWith(q) - a.t.toLowerCase().startsWith(q));
  }
  dl() {
    return [
      ["lantern", 5, 1, "Ready"],
      ["lantern", 6, 0.64, "1 min left"],
      ["salt", 0, 0.22, "9 min left"],
      ["bus", 7, 0, "Waiting"],
      ["cedar", 2, -1, "Source stopped"],
    ];
  }
  // ---- drawing ----
  put(x, y, str, o = {}) {
    if (y < 0 || y >= this.rows) return x;
    str = cutTo(String(str), Math.min(o.max ?? 999, this.cols - x));
    for (const c of str) {
      const w = wide(c);
      if (x >= 0 && x + w <= this.cols) {
        const q = this.cell[y][x];
        q.c = c;
        q.f = o.fg || this.k.text;
        q.b = o.b || 0;
        if (o.bg) q.g = o.bg;
        if (w === 2) {
          this.cell[y][x + 1].c = "";
          if (o.bg) this.cell[y][x + 1].g = o.bg;
        }
      }
      x += w;
    }
    return x;
  }
  fill(x, y, w, h, g) {
    for (let j = Math.max(0, y); j < Math.min(this.rows, y + h); j++)
      for (let i = Math.max(0, x); i < Math.min(this.cols, x + w); i++)
        this.cell[j][i] = { c: " ", f: this.k.text, g };
  }
  big(x, y, str, n, o = {}) {
    const max = o.max ?? this.cols - x - 2;
    if (this.tier !== "kitty") {
      this.put(x, y, str, { ...o, b: 1, max });
      return 1;
    }
    while (n > 1 && len(str) * n > max) n--;
    if (n === 1) {
      this.put(x, y, str, { ...o, b: 1, max });
      return 1;
    }
    this.bigs.push({ x, y, str, n, c: o.fg || this.k.text });
    return n;
  }
  img(a, x, y, w, h, o = {}) {
    this.imgs.push({ a, x, y, w, h, ...o });
  }
  tail(q, m) {
    const a = [...q];
    let cut = 0;
    while (len(a.join("")) > m - cut) {
      a.shift();
      cut = 1;
    }
    return (cut ? "…" : "") + a.join("");
  } // keep the end you are typing in view
  hit(x, y, w, h, f, over) {
    this.hits.push({ x, y, w, h, f, over });
  }
  keys(list) {
    let x = this.px;
    const y = this.rows - 2;
    for (const [key, label, k] of list) {
      const n = len(key) + len(label) + 1;
      if (x + n > this.cols - this.px) break;
      this.put(x, y, key, { fg: this.k.text, b: 1 });
      this.put(x + len(key) + 1, y, label, { fg: this.k.dim });
      this.hit(x - 1, y - 1, n + 2, 3, () => this.key(k));
      x += n + 3;
    }
  }
  query(ph = "Type a title") {
    const s = this.s,
      k = this.k,
      x = this.px,
      y = this.qy ?? 1,
      on = this.still || document.activeElement === this.canvas;
    this.put(x, y, "❯", { fg: k.accent, b: 1 });
    const e = s.q
      ? this.put(x + 2, y, this.tail(s.q, this.cols - x * 2 - 4), { b: 1 })
      : (this.put(x + 2, y, ph, { fg: k.dim, max: this.cols - x * 2 - 6 }), x + 2);
    if (on) {
      this.cell[y][e].g = k.accent;
      this.cell[y][e].f = k.on;
    } else this.cell[y][e].o = k.accent;
    if (this.inp) {
      this.inp.style.display = "";
      this.inp.style.top = `calc(${((y + 0.5) / this.rows) * 100}% - 24px)`;
    }
  }
  lanes(y) {
    const s = this.s,
      k = this.k;
    let x = this.px;
    ["All", "Anime", "Series", "Films", "YouTube"].forEach((l, i) => {
      const on = i === s.lane;
      if (on) this.put(x - 1, y, ` ${l} `, { fg: k.text, bg: k.raised, b: 1 });
      else this.put(x, y, l, { fg: k.dim });
      const X = x;
      this.hit(X - 1, y, len(l) + 2, 1, () => {
        s.lane = i;
        s.sel = 0;
        this.draw();
      });
      x += len(l) + 3;
    });
  }
  bar(x, y, w, p, c) {
    const f = Math.round(w * p);
    for (let i = 0; i < w; i++) this.put(x + i, y, "━", { fg: i < f ? c : this.k.line });
  }
  button(x, y, key, label, k) {
    const t = ` ${key}  ${label} `;
    this.put(x, y, t, { fg: this.k.on, bg: this.k.accent, b: 1 });
    this.hit(x, y, len(t), 1, () => this.key(k));
    return x + len(t);
  }
  ratio() {
    return this.ch / this.cw;
  }
  poster(id, x, y, h, o = {}) {
    const w = Math.round((h * this.ratio() * 2) / 3);
    this.img(id, x, y, w, h, { letter: true, r: 0.035, z: 1, ...o });
    return w;
  }
  epName(s = this.s) {
    const t = Art.by[s.id];
    return t.k === "movie" ? "Film" : t.k === "youtube" ? t.g : `Episode ${s.ep}`;
  }

  view_open(e) {
    const k = this.k,
      W = this.cols,
      H = this.rows,
      x = this.px,
      big = this.tier === "kitty";
    this.img(this.first || "lantern", 0, 0, W, H, { scrim: "open" });
    let y = Math.round(H * (H < 26 ? 0.3 : 0.34));
    const n = !big ? 1 : W >= 100 && H >= 28 ? 4 : W >= 56 ? 3 : 2,
      on = this.still || this.calm || document.activeElement !== this.canvas || (e * 1.6) % 2 < 1.3;
    this.qy = y;
    if (big) {
      this.bigs.push({ x, y, str: "❯", n, c: k.accent });
      if (on) this.blocks2 = [x + 2 * n, y, n, n];
      this.bigs.push({ x: x + 2 * n + (n > 2 ? 0 : 0), y, str: "Type a title", n, c: k.text });
      if (this.inp) {
        this.inp.style.display = "";
        this.inp.style.top = `${(y / H) * 100}%`;
      }
    } else this.query();
    this.hit(x, y, W - 2 * x, n, () => this.inp?.focus());
    this.put(x + 2 * n, y + n + (n > 1 ? 0 : 1), 'Try "moth"', { fg: k.soft });
    this.keys([
      ["Enter", "try “lantern”", "Enter"],
      ["↑↓", "browse", "ArrowDown"],
      ["/", "commands", "/"],
    ]);
    if (e < 1.4) this.anim = 1;
    else if (!this.still && !this.calm) this.slow = 1;
  }
  view_nompv() {
    const k = this.k,
      W = this.cols,
      H = this.rows,
      x = this.px;
    this.img("lantern", 0, 0, W, H, { scrim: "heavy" });
    if (this.tier === "kitty" && W > 70)
      this.img("fox:peek", W - 24, Math.round(H * 0.3), 18, 9, { z: 2 });
    let y = Math.round(H * 0.24);
    y += this.big(x, y, "mpv is missing", 2) + 1;
    for (const l of wrap(
      "Kunai plays video in mpv. Run this in another terminal:",
      Math.min(54, W - 2 * x),
    ))
      this.put(x, y++, l, { fg: k.soft });
    y++;
    this.fill(x, y, Math.min(44, W - 2 * x), 3, k.raised);
    this.put(x + 2, y + 1, "sudo pacman -S mpv", { bg: k.raised, b: 1 });
    this.put(x + Math.min(44, W - 2 * x) - 10, y + 1, this.s.pick === 1 ? "copied" : "c copy", {
      bg: k.raised,
      fg: this.s.pick === 1 ? k.ok : k.dim,
    });
    this.hit(x, y, 44, 3, () => this.key("c"));
    y += 4;
    this.put(x, y, "◌", { fg: k.warn });
    for (const l of wrap("Continues by itself once mpv is there.", W - 2 * x - 2))
      this.put(x + 2, y++, l, { fg: k.soft });
    this.keys([
      ["Enter", "check now", "Enter"],
      ["Esc", "browse anyway", "Escape"],
    ]);
  }
  view_search() {
    const k = this.k,
      s = this.s,
      W = this.cols,
      H = this.rows,
      x = this.px,
      L = this.found(),
      sp = W >= 76;
    this.query();
    this.lanes(3);
    if (!L.length) {
      if (this.tier === "kitty") this.img("fox:oops", x, 6, 14, 7, { z: 2 });
      const y = this.tier === "kitty" ? 14 : 7;
      this.put(x, y, `No match for “${s.q}”`, { b: 1, max: W - 2 * x });
      this.put(x, y + 1, "Try fewer words.", { fg: k.soft, max: W - 2 * x });
      this.keys([
        ["Backspace", "edit", "Backspace"],
        ["Tab", "filter", "Tab"],
        ["Esc", "home", "Escape"],
      ]);
      return;
    }
    s.sel = Math.min(s.sel, L.length - 1);
    const lw = sp ? Math.floor(W * 0.5) : W - x,
      rh = H >= 26 ? 3 : 2,
      y0 = 5,
      fit = Math.floor((H - y0 - 3) / rh),
      off = Math.max(0, Math.min(s.sel - Math.floor(fit / 2), L.length - fit)),
      cur = L[s.sel];
    if (sp) {
      const ix = lw - 6;
      this.img(cur.id, ix, 0, W - ix, H - 3, { scrim: "left" });
    }
    L.slice(off, off + fit).forEach((t, i) => {
      const y = y0 + i * rh,
        on = off + i === s.sel,
        g = on ? k.raised : undefined,
        w = lw - x - (sp ? 2 : 0);
      if (on) {
        this.fill(x - 1, y, w + 1, Math.min(rh, 2), g);
        this.put(x - 1, y, "▌", { fg: k.accent, bg: g });
        this.put(x - 1, y + 1, "▌", { fg: k.accent, bg: g });
      }
      const e = this.put(x + 1, y, t.t, { b: 1, bg: g, max: w - 8 });
      if (t.jp && e + 2 + len(t.jp) < x + w - 6) this.put(e + 2, y, t.jp, { fg: k.dim, bg: g });
      this.put(x + w - 5, y, t.y, { fg: k.dim, bg: g });
      const e2 = this.put(x + 1, y + 1, KIND[t.k], { fg: k[t.k], bg: g });
      this.put(e2 + 2, y + 1, t.m, { fg: k.soft, bg: g, max: w - (e2 - x) - 3 });
      this.hit(
        x - 1,
        y,
        w,
        rh,
        () => {
          if (s.sel === off + i) this.key("Enter");
          else {
            s.sel = off + i;
            this.draw();
          }
        },
        () => {
          if (s.sel !== off + i) {
            s.sel = off + i;
            this.draw();
          }
        },
      );
    });
    if (L.length > fit) this.put(x + 1, H - 3, `${L.length - fit} more`, { fg: k.dim });
    if (sp) {
      const px = lw + 5,
        w = W - px - 3;
      let y = H - 12;
      const ls = wrap(cur.s, Math.min(46, w));
      y -= Math.max(0, ls.length - 3);
      y += this.big(px, y, cur.t, 2, { max: w }) + (this.tier === "kitty" ? 1 : 1);
      for (const l of ls) this.put(px, y++, l, { fg: k.text });
    }
    this.keys([
      ["Enter", "play", "Enter"],
      ["→", "details", "ArrowRight"],
      ["Tab", "filter", "Tab"],
      ["Esc", "home", "Escape"],
    ]);
  }
  view_title() {
    const k = this.k,
      s = this.s,
      t = Art.by[s.id],
      W = this.cols,
      H = this.rows,
      x = this.px,
      film = t.k === "movie" || t.k === "youtube";
    this.img(s.id, 0, 0, W, H, { scrim: "title" });
    this.query();
    let y = H >= 30 ? 5 : 3;
    y += this.big(x, y, t.t, H >= 26 ? 3 : 2, { max: Math.floor(W * 0.86) });
    if (t.jp && H > 22) this.put(x, y++, t.jp, { fg: k.soft });
    y += H >= 26 ? 1 : 0;
    const e = this.put(x, y, KIND[t.k], { fg: k[t.k], b: 1 });
    this.put(e + 2, y++, `${t.y}, ${t.m}`, { fg: k.text, max: W - e - 4 });
    y += H >= 26 ? 1 : 0;
    for (const l of wrap(t.s, Math.min(48, W - 2 * x)).slice(0, H < 22 ? 2 : 4))
      this.put(x, y++, l, { fg: k.text });
    y++;
    const be = this.button(x, y, "Enter", film ? "Play" : `Play episode ${s.ep}`, "Enter");
    if (W > 70) this.put(be + 3, y, "Japanese, English subtitles", { fg: k.soft, max: W - be - 5 });
    if (!film) {
      const th = H >= 30 ? 6 : H >= 24 ? 5 : 3,
        tw = Math.round((th * this.ratio() * 16) / 9),
        n = Math.max(1, Math.floor((W - 2 * x + 2) / (tw + 2))),
        off = Math.max(0, Math.min(s.ep - 1 - Math.floor(n / 2), 12 - n)),
        ty = H - th - 6;
      if (ty > y + 0)
        for (let i = 0; i < n; i++) {
          const ep = off + i + 1,
            on = ep === s.ep,
            X = x + i * (tw + 2);
          this.img(s.id, X, ty, tw, th, { shift: ep, z: 1, dimmed: !on, frame: on });
          this.put(X, ty + th, `${ep}`, { fg: on ? k.accent : k.soft, b: on });
          this.put(X + 3, ty + th, EPS[ep - 1], { fg: on ? k.text : k.dim, max: tw - 3, b: on });
          this.hit(
            X,
            ty,
            tw,
            th + 1,
            () => {
              if (s.ep === ep) this.key("Enter");
              else {
                s.ep = ep;
                this.draw();
              }
            },
            () => {
              if (s.ep !== ep && !this.hold) {
                s.ep = ep;
                this.hold = setTimeout(() => {
                  this.hold = 0;
                }, 180);
                this.draw();
              }
            },
          );
        }
    }
    this.keys([
      ["Enter", "play", "Enter"],
      ...(film ? [] : [["←→", "episode", "ArrowRight"]]),
      ["Esc", "home", "Escape"],
    ]);
  }
  view_finding(e) {
    const k = this.k,
      s = this.s,
      t = Art.by[s.id],
      W = this.cols,
      H = this.rows,
      x = this.px;
    this.img(s.id, 0, 0, W, H, { scrim: "heavy" });
    if (this.still) e = 1.9;
    const src = [
        ["harbor", 0.5, 1.3, 2.5, "1080p, English subtitles"],
        ["kestrel", 0.9, 1.0, 0, "not here"],
        ["northpine", 0.7, 1.8, 3.4, "720p"],
        ["juniper", 1.2, 2.9, 4, "1080p, no subtitles"],
      ],
      win = e > 2.5;
    let y = Math.max(2, Math.round(H * 0.16));
    y += this.big(x, y, t.t, 2);
    this.put(
      x,
      y,
      `${this.epName()}${t.k === "movie" || t.k === "youtube" ? "" : "  " + EPS[s.ep - 1]}`,
      { fg: k.soft, max: W - 2 * x },
    );
    y += 3;
    const nw = 11,
      small = W < 70,
      tw = small ? W - 2 * x - nw : Math.min(44, W - 2 * x - nw - 28);
    for (const [n, a, b, c, r] of src) {
      const dead = !c && e > b,
        good = win && n === "harbor",
        p = good
          ? 1
          : dead
            ? 0.42
            : Math.min(
                0.96,
                e < a
                  ? (0.12 * e) / a
                  : e < b
                    ? 0.12 + (0.4 * (e - a)) / (b - a)
                    : 0.52 + (0.44 * (e - b)) / Math.max(0.1, (c || 9) - b),
              ),
        col = good ? k.ok : dead ? k.line : win ? k.line : k.accent;
      this.put(x, y, n, { fg: good ? k.text : dead || win ? k.dim : k.text, b: good });
      const f = Math.round(tw * p);
      for (let i = 0; i < tw; i++)
        this.put(x + nw + i, y, i < f ? "━" : "─", { fg: i < f ? col : k.line });
      if (!good && !dead && !win) this.put(x + nw + Math.max(0, f - 1), y, "●", { fg: k.accent });
      const st = good
        ? r
        : dead
          ? r
          : win
            ? "not needed"
            : e < a
              ? "asking"
              : e < b
                ? "found"
                : "checking it plays";
      if (small) this.put(x + nw, y + 1, st, { fg: good ? k.ok : k.dim });
      else this.put(x + nw + tw + 2, y, st, { fg: good ? k.ok : dead ? k.dim : k.soft, max: 26 });
      y += H >= 24 ? 2 : small && H > 19 ? 2 : 1;
    }
    if (win) this.put(x, Math.min(H - 4, y + 1), "Opening in mpv", { b: 1 });
    if (this.tier === "kitty" && W > 100)
      this.img(win ? "fox:go" : "fox:seek", W - 25, H - 14, 20, 10, { z: 2 });
    this.keys([["Esc", "cancel", "Escape"]]);
    this.anim = 1;
    if (e > 3.3 && !this.still && !this.did.p) {
      this.did.p = 1;
      this.go("playing", { pos: s.pos || 0 });
    }
  }
  view_playing(e, dt) {
    const k = this.k,
      s = this.s,
      t = Art.by[s.id],
      W = this.cols,
      H = this.rows,
      x = this.px,
      D = 1420;
    if (this.still) s.pos = s.pos || 96;
    else if (!s.paused) s.pos += dt * 4;
    if (s.pos >= D - 2) return this.go("after");
    const side = W >= 100,
      fh = H >= 30 ? H - 13 : Math.max(5, H - 12),
      fw = side ? Math.min(W - 2 * x - 36, Math.round((fh * this.ratio() * 16) / 9)) : W - 2 * x;
    const rem = D - s.pos;
    let y = 1;
    this.put(x, y, t.t, { b: 1, max: W - 2 * x - 22 });
    const w2 = "Playing";
    this.put(W - x - len(w2) - 2, y, s.paused ? "‖" : "▶", { fg: k.ok });
    this.put(W - x - len(w2), y, s.paused ? "Paused " : w2, { fg: k.soft });
    this.put(
      x,
      2,
      `${this.epName()}  ${t.k === "movie" || t.k === "youtube" ? "" : EPS[s.ep - 1]}`,
      { fg: k.soft, max: W - 2 * x },
    );
    this.img(s.id, x, 4, fw, fh, { shift: Math.floor(s.pos / 55) + s.ep * 3, z: 1 });
    if (side) {
      const X = x + fw + 4,
        w = W - X - x;
      let Y = 4;
      const nx = Math.min(12, s.ep + 1),
        film = t.k === "movie" || t.k === "youtube";
      this.put(X, Y++, "Next", { fg: k.dim });
      const h2 = Math.round(((w / this.ratio()) * 9) / 16),
        id = film ? "cedar" : s.id;
      this.img(id, X, Y, w, h2, { shift: nx + 2, z: 1 });
      Y += h2;
      this.put(X, Y++, film ? Art.by.cedar.t : `${nx}  ${EPS[nx - 1]}`, { b: 1, max: w });
      Y++;
      for (const [a, b] of [
        ["Audio", "Japanese"],
        ["Subtitles", "English"],
        ["Quality", "1080p"],
        ["Source", "harbor"],
      ])
        if (Y < H - 7) {
          this.put(X, Y, a, { fg: k.dim });
          this.put(X + 11, Y++, b, { fg: k.text, max: w - 11 });
        }
    }
    const ty = 4 + fh + 2,
      tw = W - 2 * x,
      X = (v) => x + Math.round((v / D) * (tw - 1));
    for (let i = 0; i < tw; i++) {
      const v = (i / (tw - 1)) * D,
        mark = (v >= 88 && v < 178) || v > 1290;
      this.put(x + i, ty, "━", { fg: v <= s.pos ? k.accent : mark ? k.dim : k.line });
    }
    this.put(X(s.pos), ty, "●", { fg: k.text });
    if (tw > 50) {
      this.put(X(88), ty + 1, "opening", { fg: k.dim });
      this.put(X(1290), ty + 1, "credits", { fg: k.dim });
    }
    this.hit(x, ty - 1, tw, 2, () => {});
    this.hits.at(-1).drag = 1;
    const lab = mmss(s.pos),
      lx = Math.max(x, Math.min(W - x - 5, X(s.pos) - 2));
    this.put(lx, ty - 1, lab, { b: 1 });
    if (lx < W - x - 14)
      this.put(W - x - len(mmss(rem)) - 5, ty - 1, `${mmss(rem)} left`, { fg: k.dim });
    if (s.seek && performance.now() - s.seek < 1300) {
      const h = H >= 30 ? 6 : 4,
        w = Math.round((h * this.ratio() * 16) / 9);
      this.img(s.id, Math.max(x, Math.min(W - x - w, X(s.pos) - (w >> 1))), ty - 1 - h, w, h, {
        shift: Math.floor(s.pos / 30) + 1,
        z: 3,
        frame: 1,
      });
    }
    const intro = s.pos >= 88 && s.pos < 178,
      cr = s.pos > 1290;
    if (intro || cr) {
      const l = intro ? "Skip opening" : "Next episode",
        bw = len(l) + 9;
      this.button(x + fw - bw - 1, 4 + fh - 2, "Enter", l, "Enter");
      this.top = { x: x + fw - bw - 1, y: 4 + fh - 2, w: bw };
    }
    this.keys([
      ["Space", s.paused ? "play" : "pause", " "],
      ...(W < 56 ? [] : [["←→", "30 s", "ArrowRight"]]),
      ["n", "next", "n"],
      ["o", "source", "o"],
      ["Esc", "stop", "Escape"],
    ]);
    this.anim = 1;
  }
  view_after(e) {
    const k = this.k,
      s = this.s,
      t = Art.by[s.id],
      W = this.cols,
      H = this.rows,
      x = this.px,
      nx = Math.min(12, s.ep + 1),
      left = this.still ? 6 : Math.max(0, 12 - e);
    this.img(s.id, 0, 0, W, H, { shift: nx + 2, scrim: "after" });
    let y = Math.max(2, Math.round(H * 0.2));
    this.put(x, y++, t.t, { fg: k.soft, b: 1 });
    y += this.big(x, y, EPS[nx - 1], 3, { max: W - 2 * x });
    this.put(x, y, `Episode ${nx} in ${Math.ceil(left)} s`, { b: 1 });
    y++;
    this.bar(x, y, Math.min(34, W - 2 * x), 1 - left / 12, k.accent);
    y += 2;
    this.button(x, y, "Enter", "Play now", "Enter");
    y += 3;
    if (!s.kept) {
      for (const l of wrap(
        "Keep Japanese audio and English subtitles for all anime?",
        Math.min(46, W - 2 * x),
      ))
        this.put(x, y++, l, { fg: k.text });
      let X = x;
      for (const [a, l] of [
        ["y", "Yes"],
        ["l", "Later"],
      ]) {
        this.put(X, y, a, { b: 1, fg: k.accent });
        const E = this.put(X + 2, y, l, { fg: k.soft });
        this.hit(X, y, E - X, 1, () => this.key(a));
        X = E + 4;
      }
    } else
      this.put(
        x,
        y,
        s.kept === "yes" ? "✓ Saved. Change it with /languages" : "Kunai will ask another time.",
        { fg: s.kept === "yes" ? k.ok : k.soft, max: W - 2 * x },
      );
    this.keys([
      ["s", "stop here", "s"],
      ["/", "commands", "/"],
    ]);
    if (!this.still) {
      this.anim = 1;
      if (left <= 0 && !this.did.n) {
        this.did.n = 1;
        this.play(s.id, nx);
      }
    }
  }
  view_consent() {
    const k = this.k,
      s = this.s,
      W = this.cols,
      H = this.rows,
      x = this.px,
      m = Math.min(60, W - 2 * x);
    let y = Math.max(2, Math.round(H * 0.14));
    y += this.big(x, y, "Count this install?", 2, { max: W - 2 * x }) + 1;
    for (const l of wrap("At most one message a day. Here is an example:", m))
      this.put(x, y++, l, { fg: k.soft });
    y++;
    const J = [
      ["id", "random, new every month"],
      ["version", "0.5.0"],
      ["system", "linux x64"],
      ["day", "2026-12-22"],
    ];
    this.fill(x, y, m, J.length + 2, k.surface);
    y++;
    for (const [a, b] of J) {
      this.put(x + 2, y, a, { fg: k.dim, bg: k.surface });
      this.put(x + 12, y++, b, { bg: k.surface, max: m - 13 });
    }
    y += 2;
    for (const l of wrap("Never titles, searches, sources or your address.", m))
      this.put(x, y++, l, { fg: k.soft });
    y++;
    if (s.pick < 0) {
      [
        ["y", "Yes, count me"],
        ["n", "No, send nothing"],
      ].forEach(([a, l]) => {
        this.put(x, y, ` ${a} `, { b: 1, bg: k.raised });
        this.put(x + 5, y, l);
        this.hit(x, y, 24, 1, () => this.key(a));
        y += 2;
      });
    } else
      this.put(
        x,
        y,
        s.pick ? "✓ This is a preview. Nothing was sent." : "✓ Off. Nothing sent, no id made.",
        { fg: k.ok, max: W - 2 * x },
      );
    this.keys([["Esc", "same as no", "Escape"]]);
  }
  view_home(e, dt, off) {
    const k = this.k,
      s = this.s,
      W = this.cols,
      H = this.rows,
      x = this.px,
      R = off ? OFFLINE : SHELF[s.row][1];
    s.sel = Math.min(s.sel, R.length - 1);
    const [id, ep, p, m] = R[s.sel],
      t = Art.by[id],
      film = !ep;
    this.img(id, 0, 0, W, H, { scrim: "home" });
    this.query(off ? "Search downloads" : "Type a title");
    if (off) {
      const w = "Offline";
      if (W > 40) this.put(W - x - len(w), 1, w, { fg: k.warn });
    }
    const ph = H >= 32 ? 11 : H >= 26 ? 9 : H >= 22 ? 7 : 5,
      sy = H - ph - 5;
    let y = H >= 32 ? 5 : 3;
    const room = sy - y - 2;
    y += this.big(x, y, t.t, room >= 9 ? 3 : 2, { max: Math.floor(W * 0.9) });
    if (room >= 9) y++;
    this.put(x, y++, film ? (p ? `${m} min left` : t.m) : `Episode ${ep}  ${EPS[ep - 1]}`, {
      fg: k.text,
      b: 1,
      max: W - 2 * x,
    });
    if (p) {
      this.bar(x, y, Math.min(30, W - 24), p, k.accent);
      this.put(x + Math.min(30, W - 24) + 2, y++, film ? "" : `${m} min left`, { fg: k.soft });
    } else if (room > 5) {
      for (const l of wrap(t.s, Math.min(46, W - 2 * x)).slice(0, 2))
        this.put(x, y++, l, { fg: k.soft });
    }
    if (y + 1 < sy - 2) this.button(x, y + 1, "Enter", p ? "Resume" : "Play", "Enter");
    let X = x;
    (off ? ["Downloaded"] : SHELF.map((r) => r[0])).forEach((l, i) => {
      const on = off || i === s.row;
      this.put(X, sy - 1, l, { fg: on ? k.text : k.dim, b: on });
      if (on) this.under.push([X, sy - 1, len(l)]);
      this.hit(X, sy - 1, len(l), 1, () => {
        s.row = i;
        s.sel = 0;
        this.draw();
      });
      X += len(l) + 4;
    });
    if (this.tier === "text") {
      R.forEach(([a, E, P, left], i) => {
        const on = i === s.sel,
          row = sy + 1 + i * 2;
        if (row > H - 4) return;
        if (on) {
          this.fill(x - 1, row, W - 2 * x + 2, 1, k.raised);
          this.put(x - 1, row, "▌", { fg: k.accent, bg: k.raised });
        }
        const g = on ? k.raised : undefined;
        this.put(x + 1, row, Art.by[a].t, { b: on, bg: g, max: 26 });
        this.put(x + 28, row, E ? `Episode ${E}` : KIND[Art.by[a].k], { fg: k.soft, bg: g });
        if (W > 56) this.put(x + 42, row, P ? `${left} min left` : "", { fg: k.dim, bg: g });
        this.hit(x, row, W, 1, () => {
          s.sel = i;
          this.draw();
        });
      });
      this.keys([
        ["Enter", p ? "resume" : "play", "Enter"],
        ["Space", "details", " "],
        ["/", "commands", "/"],
      ]);
      return;
    }
    X = x;
    const others = off ? [] : [...R, ...SHELF.flatMap((r, i) => (i === s.row ? [] : r[1]))];
    (off ? R : others).forEach(([a, , P], i) => {
      const on = i === s.sel,
        inrow = i < R.length,
        w = Math.round((ph * this.ratio() * 2) / 3);
      if (!inrow || X + w > W - 1) return;
      this.poster(a, X, sy + 1, ph, { dimmed: !on, frame: on });
      if (P) this.bars.push([X, sy + ph, w, P]);
      if (this.tier === "text") {
        this.fill(X, sy + 1, w, ph, on ? k.raised : k.surface);
        wrap(Art.by[a].t, w - 2)
          .slice(0, ph)
          .forEach((l, j) =>
            this.put(X + 1, sy + 1 + j, l, {
              bg: on ? k.raised : k.surface,
              b: on,
              fg: on ? k.text : k.soft,
              max: w - 2,
            }),
          );
      }
      this.hit(
        X,
        sy + 1,
        w,
        ph,
        () => {
          if (on) this.key("Enter");
          else {
            s.sel = i;
            this.draw();
          }
        },
        () => {
          if (s.sel !== i) {
            s.sel = i;
            this.draw();
          }
        },
      );
      X += w + 2;
    });
    this.keys([
      ["Enter", p ? "resume" : "play", "Enter"],
      ["Space", "details", " "],
      ["↑↓←→", "move", "ArrowRight"],
      ["/", "commands", "/"],
    ]);
  }
  view_offline(e, dt) {
    this.view_home(e, dt, true);
  }
  view_calendar() {
    const k = this.k,
      s = this.s,
      W = this.cols,
      H = this.rows,
      x = this.px,
      all = DAYS.flatMap((d) => d[1]),
      [id] = all[s.dsel] || all[0],
      thumbs = this.tier !== "text" && W >= 76;
    this.img(id, 0, 0, W, H, { scrim: "heavy" });
    this.query();
    let y = 3;
    y += this.big(x, y, "Schedule", H >= 24 ? 2 : 1) + 1;
    let i = 0;
    for (const [day, list] of DAYS) {
      this.put(x, y++, day, { b: 1, fg: day === "Today" ? k.accent : k.soft });
      for (const [a, ep, at, out] of list) {
        const n = i++,
          h = thumbs ? 4 : 2;
        if (y + h > H - 3) break;
        this.line(n, y, h, n === s.dsel, (X, g) => {
          if (thumbs) {
            const tw = Math.round((h * this.ratio() * 16) / 9);
            this.img(a, X, y, tw, h, { shift: ep, z: 1, dimmed: !out });
            X += tw + 2;
          }
          const top = y + (thumbs ? 1 : 0);
          this.put(X, top, Art.by[a].t, { b: 1, bg: g, max: W - X - 18 });
          this.put(X, top + 1, `Episode ${ep}`, { fg: k.soft, bg: g });
          const when = out ? "Out now" : at;
          this.put(W - x - len(when) - 1, top, when, { fg: out ? k.ok : k.soft, bg: g, b: out });
        });
        y += h;
      }
      y++;
    }
    this.keys([
      ["Enter", all[s.dsel]?.[3] ? "play" : "details", "Enter"],
      ["↑↓", "choose", "ArrowDown"],
      ["Esc", "home", "Escape"],
    ]);
  }
  view_queue() {
    const k = this.k,
      s = this.s,
      W = this.cols,
      H = this.rows,
      x = this.px,
      first = s.queue[s.dsel] || s.queue[0],
      thumbs = this.tier !== "text" && W >= 76;
    if (first) this.img(first[0], 0, 0, W, H, { scrim: "heavy" });
    this.query();
    let y = 3;
    y += this.big(x, y, "Up next", H >= 24 ? 2 : 1) + 1;
    if (!s.queue.length)
      this.put(x, y, "Nothing is waiting. Type a title to add one.", { fg: k.soft });
    s.queue.forEach(([a, ep, long], i) => {
      const h = thumbs ? 5 : 3;
      if (y + h > H - 2) return;
      this.line(i, y, thumbs ? 4 : 2, i === s.dsel, (X, g) => {
        if (thumbs) {
          const tw = Math.round((4 * this.ratio() * 16) / 9);
          this.img(a, X, y, tw, 4, { shift: ep || 4, z: 1, dimmed: i !== s.dsel });
          X += tw + 2;
        }
        const top = y + (thumbs ? 1 : 0);
        this.put(X, top, Art.by[a].t, { b: 1, bg: g, max: W - X - 16 });
        this.put(X, top + 1, ep ? `Episode ${ep}  ${EPS[ep - 1]}` : KIND[Art.by[a].k], {
          fg: k.soft,
          bg: g,
          max: W - X - 16,
        });
        this.put(W - x - len(long) - 1, top, long, { fg: k.dim, bg: g });
      });
      y += h;
    });
    this.keys([
      ["Enter", "play", "Enter"],
      ["Backspace", "remove", "Backspace"],
      ["Esc", "home", "Escape"],
    ]);
  }
  view_sync() {
    const k = this.k,
      s = this.s,
      x = this.px,
      H = this.rows;
    this.img("snow", 0, 0, this.cols, H, { scrim: "heavy" });
    this.query();
    let y = 3;
    y += this.big(x, y, "Sync", H >= 24 ? 2 : 1) + 1;
    [
      ["AniList", "Anime you finish"],
      ["TMDB", "Watchlist and favorites"],
    ].forEach(([name, what], i) => {
      this.line(i, y, 2, i === s.dsel, (X, g) => {
        this.put(X, y, name, { b: 1, bg: g });
        this.put(X, y + 1, what, { fg: k.soft, bg: g, max: this.cols - X - 14 });
        const on = s.synced[i];
        const word = on ? "Connected" : "Off";
        this.put(this.cols - x - len(word) - 1, y, word, { fg: on ? k.ok : k.dim, bg: g });
      });
      y += 3;
    });
    for (const l of wrap("Off until you connect one. An experiment for now.", this.cols - 2 * x))
      this.put(x, y++, l, { fg: k.soft });
    this.keys([
      ["Enter", s.synced[s.dsel] ? "disconnect" : "connect", "Enter"],
      ["↑↓", "choose", "ArrowDown"],
      ["Esc", "home", "Escape"],
    ]);
  }
  view_down(e) {
    const k = this.k,
      s = this.s,
      W = this.cols,
      H = this.rows,
      x = this.px,
      D = this.dl(),
      rh = H >= 30 && W < 56 ? 4 : H >= 30 ? 5 : H >= 24 ? 3 : 2;
    this.query();
    let y = 3;
    y += this.big(x, y, "Downloads", H >= 24 ? 2 : 1);
    y++;
    D.forEach(([id, ep, p, st], i) => {
      if (y + Math.min(rh, 4) > H - 2) return;
      const small = W < 56,
        t = Art.by[id],
        on = i === s.dsel,
        g = on ? k.raised : undefined,
        w = W - 2 * x;
      if (on) {
        this.fill(x - 1, y, w + 1, rh - (rh > 2 ? 1 : 0), g);
        for (let j = 0; j < rh - (rh > 2 ? 1 : 0); j++)
          this.put(x - 1, y + j, "▌", { fg: k.accent, bg: g });
      }
      let X = x + 1;
      if (rh > 2 && this.tier !== "text" && !small) {
        const th = rh - 1,
          tw = Math.round((th * this.ratio() * 16) / 9);
        this.img(id, X, y, tw, th, { shift: ep || 4, z: 1, dimmed: p === 0 });
        X += tw + 2;
      }
      if (!this.still && p > 0 && p < 1) p = Math.min(0.99, p + e * 0.004);
      const y1 = rh === 5 ? y + 1 : y,
        wr = p < 0 ? "Retry" : p === 1 ? "Ready" : p ? st : "Waiting",
        c = p < 0 ? k.warn : p === 1 ? k.ok : k.soft;
      this.put(X, y1, t.t, { b: 1, bg: g, max: W - x - X - (small ? 1 : 22) });
      this.put(X, y1 + 1, ep ? `Episode ${ep}` : "Film", { fg: k.soft, bg: g });
      if (!small || p <= 0 || p === 1)
        this.put(
          small && rh > 2 ? X : W - x - len(wr) - 1,
          small && rh > 2 ? y1 + 2 : y1 + (small ? 1 : 0),
          wr,
          { fg: c, bg: g },
        );
      const bx = X + 13,
        bw = W - x - bx - 1;
      if (p > 0 && p < 1) this.bar(bx, y1 + 1, bw, p, k.accent);
      else if (p < 0 && !small) this.put(bx, y1 + 1, st, { fg: k.soft, bg: g, max: bw });
      this.hit(
        x - 1,
        y,
        w,
        rh,
        () => {
          if (on) this.key("Enter");
          else {
            s.dsel = i;
            this.draw();
          }
        },
        () => {
          if (s.dsel !== i) {
            s.dsel = i;
            this.draw();
          }
        },
      );
      y += rh;
    });
    this.keys([
      ["Enter", D[s.dsel][2] < 0 ? "try another source" : "play", "Enter"],
      ["↑↓", "choose", "ArrowDown"],
      ["Esc", "home", "Escape"],
    ]);
    if (!this.still) this.slow = 1;
  }
  view_failed() {
    const k = this.k,
      s = this.s,
      t = Art.by[s.id],
      film = t.k === "movie" || t.k === "youtube",
      W = this.cols,
      H = this.rows,
      x = this.px;
    this.img(s.id, 0, 0, W, H, { scrim: "heavy" });
    let y = Math.max(2, Math.round(H * 0.14));
    this.put(x, y++, t.t, { fg: k.soft, b: 1, max: W - 2 * x });
    y +=
      this.big(x, y, film ? "No source has it" : `No source has episode ${s.ep}`, W < 56 ? 1 : 2, {
        max: W - 2 * x,
      }) + 1;
    for (const l of wrap(
      film
        ? "Three don’t list it. One timed out."
        : "Two stop at episode 6. One timed out. One would not play.",
      Math.min(60, W - 2 * x),
    ))
      this.put(x, y++, l, { fg: k.soft });
    y++;
    this.button(x, y, "Enter", "Try again", "Enter");
    y += 2;
    for (const [a, l] of film
      ? []
      : [
          ["e", "Other episodes"],
          ["v", "English dub"],
        ]) {
      this.put(x, y, ` ${a} `, { b: 1, bg: k.raised });
      this.put(x + 5, y, l, { max: W - 2 * x - 5 });
      this.hit(x, y, len(l) + 6, 1, () => this.key(a));
      y += H >= 24 ? 2 : 1;
    }
    if (this.tier === "kitty" && W > 90)
      this.img("fox:oops", W - 28, Math.round(H * 0.34), 22, 11, { z: 2 });
    this.keys([
      ["Esc", "home", "Escape"],
      ["/", "commands", "/"],
    ]);
  }
  palette() {
    const k = this.k,
      s = this.s,
      L = this.cmds(),
      x = this.px - 1,
      w = Math.min(58, this.cols - 2 * x),
      h = Math.max(1, L.length) + 4;
    this.qy = undefined;
    this.fill(0, 0, this.cols, 1, k.bg);
    this.fill(x, 0, w, h, k.surface);
    this.imgs = this.imgs.filter((i) => !(i.z > 0 && i.x < x + w && i.y < h));
    this.bigs = this.bigs.filter((b) => b.y >= h);
    this.pal = { x, y: 0, w, h };
    this.put(x + 1, 1, "❯", { fg: k.accent, bg: k.surface, b: 1 });
    const e = this.put(x + 3, 1, this.tail(s.q, w - 6), { b: 1, bg: k.surface });
    this.cell[1][e].g = k.accent;
    L.forEach(([n, d, v], i) => {
      const on = i === s.sel,
        g = on ? k.raised : k.surface,
        y = 3 + i;
      this.fill(x, y, w, 1, g);
      if (on) this.put(x, y, "▌", { fg: k.accent, bg: g });
      this.put(x + 2, y, "/" + n, { b: on, bg: g });
      this.put(x + 15, y, d, { fg: on ? k.soft : k.dim, bg: g, max: w - 16 });
      this.hit(
        x,
        y,
        w,
        1,
        () => this.go(v),
        () => {
          if (s.sel !== i) {
            s.sel = i;
            this.draw();
          }
        },
      );
    });
    if (!L.length) this.put(x + 2, 3, "Unknown command", { fg: k.soft, bg: k.surface, max: w - 3 });
  }

  run() {
    if (this.raf || this.still) return this.still && this.draw();
    const f = (now) => {
      this.raf = 0;
      if (!this.canvas.isConnected) return;
      const dt = Math.min(0.1, (now - (this.last || now)) / 1000);
      this.last = now;
      this.draw(dt);
      // Drawing can move to the next view, which starts its own loop.
      if (this.raf) return;
      if (this.seen && (this.anim || this.cut)) this.raf = requestAnimationFrame(f);
      else if (this.seen && this.slow) this.raf = setTimeout(() => requestAnimationFrame(f), 250);
      else this.last = 0;
    };
    this.raf = requestAnimationFrame(f);
  }
  draw(dt = 0) {
    this.k = THEMES[this.theme];
    const W = this.cols,
      H = this.rows,
      bw = this.canvas.parentElement.clientWidth,
      dpr = Math.min(3, devicePixelRatio || 1);
    if (!bw) return;
    const cw = (this.cw = Math.max(1, Math.floor((bw * dpr) / W))),
      ch = (this.ch = Math.round(cw * 2.08)),
      cv = this.canvas;
    if (cv.width !== cw * W || cv.height !== ch * H) {
      cv.width = cw * W;
      cv.height = ch * H;
    }
    cv.style.width = "100%";
    cv.style.display = "block";
    this.px = W < 56 ? 2 : W < 90 ? 3 : 5;
    this.qy = undefined;
    this.cell = Array.from({ length: H }, () => Array.from({ length: W }, () => ({ c: " " })));
    this.imgs = [];
    this.bigs = [];
    this.hits = [];
    this.bars = [];
    this.under = [];
    this.anim = this.slow = 0;
    this.pal = this.top = this.blocks2 = null;
    if (this.inp) this.inp.style.display = "none";
    const v = this.s.v;
    this["view_" + v]((performance.now() - this.s.t0) / 1000, dt);
    if (this.s.v !== v) return;
    if (this.s.cmd) this.palette();
    this.paint();
    if (this.s.v === "home" || this.s.v === "search") this.warm();
    // Everything a key can change. Playback time is left out, so it is not read aloud.
    const { sel, q, lane, row, ep, dsel, pick, paused } = this.s;
    const now = [v, sel, q, lane, row, ep, dsel, pick, paused].join();
    if (this.say && this.told !== now) {
      this.told = now;
      this.say(this.text());
    }
  }
  text() {
    return [
      ...this.bigs.map((b) => b.str),
      ...this.cell
        .map((r) =>
          r
            .map((c) => c.c)
            .join("")
            .trim(),
        )
        .filter(Boolean),
    ]
      .join(". ")
      .replace(/[━─●▌◌]+/g, " ")
      .replace(/\s+/g, " ")
      .slice(0, 700);
  }
  scrim(g, w, h, kind, bg) {
    const a = (n) =>
        bg +
        Math.round(n * 255)
          .toString(16)
          .padStart(2, "0"),
      lin = (x0, y0, x1, y1, st) => {
        const l = g.createLinearGradient(x0, y0, x1, y1);
        st.forEach(([p, n]) => l.addColorStop(p, a(n)));
        g.fillStyle = l;
        g.fillRect(0, 0, w, h);
      },
      light = this.theme === "paper" ? 0.12 : 0;
    if (this.cols < 90) {
      lin(
        0,
        0,
        w,
        0,
        kind === "open"
          ? [
              [0, 0.55],
              [0.7, 0.5],
              [1, 0.2],
            ]
          : [
              [0, 0.7],
              [0.75, 0.62],
              [1, 0.3],
            ],
      );
    }
    if (kind === "left") {
      lin(0, 0, w * 0.72, 0, [
        [0, 1],
        [0.12, 0.94],
        [1, 0],
      ]);
      lin(0, h * 0.35, 0, h, [
        [0, 0],
        [0.6, 0.72 + light],
        [1, 0.96],
      ]);
    }
    if (kind === "heavy") {
      g.fillStyle = a(0.62 + light);
      g.fillRect(0, 0, w, h);
      lin(0, 0, w * 0.85, 0, [
        [0, 0.8],
        [1, 0],
      ]);
      lin(0, h * 0.7, 0, h, [
        [0, 0],
        [1, 0.95],
      ]);
    }
    if (kind === "title" || kind === "home") {
      lin(0, 0, w * 0.8, 0, [
        [0, 0.93],
        [0.45, 0.74 + light],
        [1, 0],
      ]);
      lin(0, h * 0.4, 0, h, [
        [0, 0],
        [0.45, 0.8],
        [1, 1],
      ]);
      lin(0, 0, 0, h * 0.16, [
        [0, 0.75],
        [1, 0],
      ]);
    }
    if (kind === "after") {
      lin(0, 0, w, 0, [
        [0, 1],
        [0.45, 0.86],
        [0.68, 0.62],
        [1, 0.05],
      ]);
      lin(0, h * 0.55, 0, h, [
        [0, 0],
        [1, 0.95],
      ]);
    }
    if (kind === "open") {
      lin(0, 0, w * 0.66, 0, [
        [0, 0.9],
        [0.5, 0.66 + light],
        [1, 0],
      ]);
      lin(0, h * 0.72, 0, h, [
        [0, 0],
        [1, 0.94],
      ]);
    }
  }
  prep(i, w, h) {
    // one prepared picture: cropped, shaded and rounded before it is "sent"
    const narrow = this.cols < 90;
    const key = [i.a, w, h, narrow, i.scrim, i.letter, i.shift, i.dimmed, i.r, this.theme].join();
    this.pc ??= new Map();
    if (this.pc.has(key)) return this.pc.get(key);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    if (i.a.startsWith("fox:")) {
      const f = foxImage(i.a.slice(4));
      if (!f.complete || !f.naturalWidth) {
        f.addEventListener("load", () => this.draw(), { once: true });
        return c;
      }
      const z = Math.min(w, h);
      g.drawImage(f, (w - z) / 2, h - z, z, z);
    } else {
      if (i.r) {
        g.beginPath();
        g.roundRect(0, 0, w, h, i.r * Math.min(w, h) * 1.4);
        g.clip();
      }
      g.drawImage(Art.get(i.a, w, h, { letter: i.letter, shift: i.shift }), 0, 0);
      if (i.scrim) this.scrim(g, w, h, i.scrim, this.k.bg);
      if (i.dimmed) {
        g.fillStyle = this.k.bg + "73";
        g.fillRect(0, 0, w, h);
      }
    }
    if (this.pc.size > 90) this.pc.delete(this.pc.keys().next().value);
    this.pc.set(key, c);
    return c;
  }
  blocks(i) {
    const c = this.prep(i, i.w * 8, i.h * 16);
    this.bc ??= new Map();
    const key = [i.a, this.cols, i.w, i.h, i.scrim, i.letter, i.shift, i.dimmed, this.theme].join();
    if (this.bc.has(key)) return this.bc.get(key);
    const o = document.createElement("canvas");
    o.width = i.w;
    o.height = i.h * 2;
    const g = o.getContext("2d", { willReadFrequently: true });
    g.imageSmoothingQuality = "high";
    g.drawImage(c, 0, 0, i.w, i.h * 2);
    if (this.bc.size > 60) this.bc.clear();
    if (!i.a.startsWith("fox")) this.bc.set(key, o);
    return o;
  }
  paint() {
    const g = this.ctx,
      { cw, ch, k, cols: W, rows: H } = this,
      R = (x, y, w, h, c) => {
        g.fillStyle = c;
        g.fillRect(x * cw, y * ch, w * cw, h * ch);
      };
    g.imageSmoothingEnabled = true;
    g.fillStyle = k.bg;
    g.fillRect(0, 0, cw * W, ch * H);
    const img = (i) => {
      if (this.tier === "text") return;
      if (this.tier === "cells") {
        g.imageSmoothingEnabled = false;
        g.drawImage(this.blocks(i), i.x * cw, i.y * ch, i.w * cw, i.h * ch);
        g.imageSmoothingEnabled = true;
      } else g.drawImage(this.prep(i, i.w * cw, i.h * ch), i.x * cw, i.y * ch);
      if (i.frame) {
        const t = Math.max(2, Math.round(cw * 0.22));
        g.strokeStyle = k.accent;
        g.lineWidth = t;
        if (this.tier === "kitty") {
          g.beginPath();
          g.roundRect(
            i.x * cw + t / 2,
            i.y * ch + t / 2,
            i.w * cw - t,
            i.h * ch - t,
            i.r ? cw * 0.6 : 0,
          );
          g.stroke();
        } else R(i.x, i.y + i.h - 0.12, i.w, 0.12, k.accent);
      }
    };
    this.imgs.filter((i) => !i.z).forEach(img);
    if (!this.fs || this.fcw !== cw) {
      g.font = `500 100px ${FONT}`;
      this.fs = Math.min(ch * 0.74, cw / (g.measureText("0").width / 100));
      this.fcw = cw;
    }
    const text = (c, r) => {
        const q = this.cell[r][c];
        if (q.g) R(c, r, 1, 1, q.g);
        if (q.o) {
          g.strokeStyle = q.o;
          g.lineWidth = Math.max(1, cw * 0.12);
          g.strokeRect(c * cw + 1, r * ch + 1, cw - 2, ch - 2);
        }
      },
      glyph = (c, r) => {
        const q = this.cell[r][c];
        if (!q.c || q.c === " ") return;
        if (q.c === "━" || q.c === "─")
          return R(c, r + (q.c === "━" ? 0.43 : 0.48), 1, q.c === "━" ? 0.14 : 0.05, q.f);
        if (q.c === "▌") return R(c, r, 0.3, 1, q.f);
        g.fillStyle = q.f;
        g.font = `${q.b ? 700 : 450} ${this.fs}px ${FONT}`;
        g.fillText(q.c, c * cw, (r + 0.5) * ch);
      };
    g.textBaseline = "middle";
    g.textAlign = "left";
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) text(c, r);
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) glyph(c, r);
    for (const [x, y, w] of this.under) R(x, y + 0.94, w, 0.07, k.accent);
    if (this.blocks2)
      R(
        ...this.blocks2.map((v, i) =>
          i === 1 ? v + 0.06 * this.blocks2[3] : i === 3 ? v * 0.88 : v,
        ),
        k.accent,
      );
    for (const b of this.bigs) {
      g.fillStyle = b.c;
      g.font = `700 ${this.fs * b.n}px ${FONT}`;
      let x = b.x;
      for (const c of b.str) {
        g.fillStyle = this.blocks2 && this.blocks2[1] === b.y && this.blocks2[0] === x ? k.on : b.c;
        g.fillText(c, x * cw, (b.y + b.n / 2) * ch);
        x += b.n * wide(c);
      }
    }
    this.imgs
      .filter((i) => i.z)
      .sort((a, b) => a.z - b.z)
      .forEach(img);
    for (const [x, y, w, p] of this.bars) {
      R(x, y + 0.8, w, 0.2, k.bg + "cc");
      R(x, y + 0.8, w * p, 0.2, k.accent);
    }
    const again = (b) => {
      for (let r = b.y; r < b.y + (b.h || 1); r++)
        for (let c = b.x; c < b.x + b.w; c++) {
          text(c, r);
          glyph(c, r);
        }
    };
    if (this.top) again(this.top);
    if (this.pal) again(this.pal);
    if (this.cut) {
      const p = (performance.now() - this.cut.t0) / this.cut.d,
        w = cw * W,
        h = ch * H;
      if (p >= 1) {
        this.cut = null;
        return;
      }
      const split = this.cut.art ? 0.22 : 0.34,
        a = Math.min(1, p / split),
        m = easeOut((p - split) / (1 - split)),
        d = m * w * 0.75,
        top = w * 0.62,
        bot = w * 0.38;
      const src = this.cut.art ? this.prep({ a: this.cut.art }, w, h) : null;
      for (const side of [-1, 1]) {
        g.save();
        g.translate(side * d, side * -d * 0.06);
        g.beginPath();
        if (side < 0) {
          g.moveTo(-2, -h);
          g.lineTo(top + w * 0.24, -h);
          g.lineTo(bot - w * 0.24, 2 * h);
          g.lineTo(-2, 2 * h);
        } else {
          g.moveTo(w + 2, -h);
          g.lineTo(top + w * 0.24, -h);
          g.lineTo(bot - w * 0.24, 2 * h);
          g.lineTo(w + 2, 2 * h);
        }
        g.clip();
        if (src) g.drawImage(src, 0, 0);
        else {
          g.fillStyle = k.bg;
          g.fillRect(-w, -h, 3 * w, 3 * h);
        }
        g.restore();
      }
      if (m < 0.5) {
        g.strokeStyle = k.accent;
        g.globalAlpha = 1 - m * 2;
        g.lineWidth = Math.max(2, cw * 0.22);
        g.beginPath();
        const t = easeOut(a);
        g.moveTo(top, 0);
        g.lineTo(top + (bot - top) * t, h * t);
        g.stroke();
        g.globalAlpha = 1;
      }
    }
  }
}
