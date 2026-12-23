import { clamp, eyelids, flame, LANTERNS, OPENING, PAINTINGS, smooth } from "@kunai/design/opening";

import { FRAGMENT, HEIGHT_PER_WIDTH, VERTEX } from "./shader";

export type PaintingName = keyof typeof PAINTINGS;

const TURN_MS = 900;
const BLINK_MS = 150;
/** Past this a phone's graphics chip works for detail the painting does not have. */
const MOST_PIXELS = 2_600_000;
const GROUND = [4, 9, 23] as const;

type Picture = { readonly texture: WebGLTexture; readonly name: PaintingName };

/** Where a painting sits: its left and top, and how many pixels wide all of it is. */
export function fitPainting(name: PaintingName, width: number, height: number) {
  const light = PAINTINGS[name];
  const tall = width < height;
  // On a phone held upright the words are below, so the picture has the top.
  const room = tall ? height * 0.62 : height;
  const across = Math.max(width, room / HEIGHT_PER_WIDTH);
  const seen = { x: width / across, y: height / across };
  const left = light.x - seen.x * (tall ? 0.5 : light.x);
  return {
    left: Math.min(Math.max(0, left), 1 - seen.x),
    top: tall
      ? 0
      : Math.min(
          Math.max(0, light.y * HEIGHT_PER_WIDTH - seen.y * light.y),
          HEIGHT_PER_WIDTH - seen.y,
        ),
    across,
  };
}

export type FilmHost = {
  readonly canvas: HTMLCanvasElement;
  /** Nothing moves: every change is a cut to the lit picture. */
  readonly still: boolean;
  /** Seconds into the film. The sound's own clock when there is sound. */
  readonly seconds: () => number;
  readonly onWords: () => void;
  /** The browser took its graphics away; the plain picture has to do. */
  readonly onLost: () => void;
};

export type Film = {
  /** Shows the film from the dark. Resolves false when this browser cannot draw it. */
  readonly start: () => Promise<boolean>;
  readonly skip: () => void;
  /** False when that painting is already the one on show. */
  readonly turnTo: (name: PaintingName) => boolean;
  /** She shuts her eyes for as long as a purr lasts. */
  readonly pet: () => void;
  /** True when this point on the canvas is on her. */
  readonly isOnHer: (x: number, y: number) => boolean;
  readonly stop: () => void;
};

const UNIFORMS = [
  "from",
  "to",
  "size",
  "fitFrom",
  "fitTo",
  "herFrom",
  "herTo",
  "turn",
  "source",
  "sinceMoon",
  "lids",
  "shine",
  "clock",
  "moving",
  "power",
  "words",
  "ground",
] as const;

function program(gl: WebGLRenderingContext): WebGLProgram | null {
  const made = gl.createProgram();
  for (const [kind, text] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(made, shader);
  }
  gl.linkProgram(made);
  return gl.getProgramParameter(made, gl.LINK_STATUS) ? made : null;
}

export const paintingFile = (name: PaintingName) => `/stage/${name}-wide.webp`;

async function fetchPainting(name: PaintingName): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = paintingFile(name);
  await image.decode();
  return image;
}

/** Asks for her painting early, so a press on the button has nothing to wait for. */
export const warmUp = () => void fetchPainting("kanna").catch(() => {});

export function createFilm({ canvas, still, seconds, onWords, onLost }: FilmHost): Film {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false });
  const drawn = gl ? program(gl) : null;
  const at = new Map<string, WebGLUniformLocation | null>();
  const pictures = new Map<PaintingName, Promise<Picture | null>>();
  let shown: Picture | null = null;
  let next: Picture | null = null;
  let turnedAt = 0;
  let wanted: PaintingName = "kanna";
  let frame = 0;
  let skipped = still;
  let told = false;
  let nextBlink = Number.POSITIVE_INFINITY;
  let purringUntil = 0;
  let gone = false;

  canvas.addEventListener("webglcontextlost", () => {
    if (gone) return;
    cancelAnimationFrame(frame);
    shown = null;
    onLost();
  });

  if (gl && drawn) {
    gl.useProgram(drawn);
    for (const name of UNIFORMS) at.set(name, gl.getUniformLocation(drawn, name));
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(drawn, "corner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1i(at.get("from") ?? null, 0);
    gl.uniform1i(at.get("to") ?? null, 1);
    gl.uniform3f(at.get("ground") ?? null, GROUND[0] / 255, GROUND[1] / 255, GROUND[2] / 255);
  }

  const load = (name: PaintingName): Promise<Picture | null> => {
    const known = pictures.get(name);
    if (known) return known;
    const loading = fetchPainting(name)
      .then((image) => {
        if (!gl || gone) return null;
        const texture = gl.createTexture();
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
        for (const [key, value] of [
          [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
          [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
          [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
          [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        ] as const)
          gl.texParameteri(gl.TEXTURE_2D, key, value);
        return { texture, name };
      })
      .catch(() => null);
    pictures.set(name, loading);
    return loading;
  };

  const measure = () => {
    const { clientWidth, clientHeight } = canvas;
    const most = Math.sqrt(MOST_PIXELS / Math.max(1, clientWidth * clientHeight));
    const sharp = Math.min(devicePixelRatio || 1, 2, Math.max(0.75, most));
    const width = Math.max(1, Math.round(clientWidth * sharp));
    const height = Math.max(1, Math.round(clientHeight * sharp));
    if (canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
  };

  /** 1 open, 0 shut, once the film is over. */
  const blinking = (now: number): number => {
    if (now < purringUntil) return 1 - smooth((purringUntil - now) / 160);
    if (still) return 1;
    if (now > nextBlink + BLINK_MS) nextBlink = now + 2600 + Math.random() * 3600;
    const since = Math.abs(now - nextBlink - BLINK_MS / 2) / (BLINK_MS / 2);
    return since < 1 ? smooth(since) : 1;
  };

  function draw(now: number): void {
    if (gone || !gl || !shown) return;
    measure();
    const { width, height } = canvas;
    const t = skipped ? OPENING.end : seconds();
    const over = t >= OPENING.end;
    if (t >= OPENING.words && !told) {
      told = true;
      nextBlink = now + 2400;
      onWords();
    }
    const progress = next ? clamp((now - turnedAt) / (still ? 1 : TURN_MS)) : 0;
    if (next && progress >= 1) {
      shown = next;
      next = null;
    }
    const set = (name: (typeof UNIFORMS)[number], ...values: readonly number[]) => {
      const place = at.get(name) ?? null;
      if (values.length === 1) gl.uniform1f(place, values[0] ?? 0);
      if (values.length === 2) gl.uniform2f(place, values[0] ?? 0, values[1] ?? 0);
      if (values.length === 3) gl.uniform3f(place, values[0] ?? 0, values[1] ?? 0, values[2] ?? 0);
    };
    const place = (picture: Picture, unit: number, fit: "fitFrom" | "fitTo") => {
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, picture.texture);
      const { left, top, across } = fitPainting(picture.name, width, height);
      set(fit, left, top, across);
    };
    const tall = width < height;
    gl.viewport(0, 0, width, height);
    place(shown, gl.TEXTURE0, "fitFrom");
    set("herFrom", shown.name === "kanna" ? 1 : 0);
    place(next ?? shown, gl.TEXTURE1, "fitTo");
    set("herTo", next?.name === "kanna" ? 1 : 0);
    set("turn", next ? Math.max(progress, 0.0001) : 0);
    const light = PAINTINGS[(next ?? shown).name];
    set("source", tall ? 0.5 : light.x, tall ? 0.28 : light.y);
    set("size", width, height);
    set("words", tall ? 0 : 1, tall ? 1 : 0);
    set("sinceMoon", over ? 60 : t - OPENING.moon);
    const lids = over ? blinking(now) : eyelids(t);
    // In the dark her eyes shine; once the moon is up they are painted ones.
    set("lids", lids);
    set("shine", over ? 0 : (1 - smooth((t - OPENING.moon) / 0.09)) * Math.min(1, lids * 4));
    set("clock", (now / 1000) % 600);
    set("moving", still ? 0 : 1);
    const breathing = LANTERNS.map((lantern, index) =>
      over ? 0.9 + (still ? 0 : 0.22 * Math.sin(now / 900 + index * 1.9)) : flame(t, lantern.at),
    );
    gl.uniform1fv(at.get("power") ?? null, breathing);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    frame = requestAnimationFrame(draw);
  }

  return {
    async start() {
      if (!gl || !drawn) return false;
      const picture = await load("kanna");
      if (!picture || gone || gl.isContextLost()) return false;
      shown = picture;
      frame = requestAnimationFrame(draw);
      return true;
    },
    skip() {
      skipped = true;
    },
    turnTo(name) {
      if (wanted === name) return false;
      wanted = name;
      skipped = true;
      void load(name).then((picture) => {
        if (!picture || gone || wanted !== name || !shown) return undefined;
        // Turning again before the last turn ended starts from the nearer picture.
        if (next && performance.now() - turnedAt > TURN_MS * 0.4) shown = next;
        next = shown.name === name ? null : picture;
        turnedAt = performance.now();
        return undefined;
      });
      return true;
    },
    pet() {
      if (shown?.name === "kanna") purringUntil = performance.now() + 1700;
    },
    isOnHer(x, y) {
      if (shown?.name !== "kanna" || next || !told) return false;
      const { left, top, across } = fitPainting("kanna", canvas.clientWidth, canvas.clientHeight);
      const [u, v] = [left + x / across, top + y / across];
      const head = Math.hypot((u - 0.752) / 0.078, (v - 0.208) / 0.066);
      const body = Math.hypot((u - 0.78) / 0.082, (v - 0.313) / 0.055);
      return Math.min(head, body) < 1;
    },
    stop() {
      gone = true;
      cancelAnimationFrame(frame);
      // Browsers keep only a few of these alive at once.
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
