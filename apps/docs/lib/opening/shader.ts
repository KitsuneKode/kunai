import { EYE, EYES, EYESHINE, LANTERNS, MOON } from "@kunai/design/opening";

/** Height over width of every painting. */
export const HEIGHT_PER_WIDTH = 0.5625;

const float = (value: number) => (Number.isInteger(value) ? `${value}.0` : String(value));
const point = ({ x, y }: { readonly x: number; readonly y: number }) =>
  `vec2(${float(x)}, ${float(Number((y * HEIGHT_PER_WIDTH).toFixed(5)))})`;

export const VERTEX = `
attribute vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`;

/**
 * One painting, lit. The same light as `apps/cli/src/app-shell/opening/light.ts`,
 * asked of every pixel at once, so it can also keep moving afterwards: the water
 * runs, the lanterns breathe, she blinks.
 *
 * Distances are in widths of the painting, so nothing here depends on the screen.
 */
export const FRAGMENT = `
precision highp float;
uniform sampler2D from, to;
uniform vec2 size;
uniform vec3 fitFrom, fitTo;
uniform float herFrom, herTo;
uniform float turn;
uniform vec2 source;
uniform float sinceMoon, lids, shine, clock, moving;
uniform float power[${LANTERNS.length}];
uniform vec2 words;
uniform vec3 ground;

const vec2 MOON = ${point(MOON)};

float outQuart(float v) { float r = 1.0 - clamp(v, 0.0, 1.0); return 1.0 - r * r * r * r; }
float smooth3(float v) { float t = clamp(v, 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

float lamp(vec2 q, vec2 at, float size) {
  vec2 d = (q - at) / (size * 1.35);
  d.y *= d.y > 0.0 ? 0.55 : 1.15;
  float away = dot(d, d);
  return max(0.0, 1.0 / (1.0 + away * away * 0.55) - 0.012);
}

float lamps(vec2 q) {
  float light = 0.0;
${LANTERNS.map((lantern, at) => `  light += lamp(q, ${point(lantern)}, ${float(lantern.size)}) * power[${at}];`).join("\n")}
  return light;
}

/** How far out from an eye this is; 1 is its edge. */
float eye(vec2 q, vec2 at, float open) {
  vec2 e = q - at;
  float c = ${float(Math.cos(EYE.tilt))}, s = ${float(Math.sin(EYE.tilt))};
  return length(vec2((e.x * c + e.y * s) / ${float(EYE.rx)}, (e.y * c - e.x * s) / (${float(EYE.ry)} * open)));
}

vec3 paint(sampler2D painting, vec2 q) {
  return texture2D(painting, vec2(q.x, q.y / ${float(HEIGHT_PER_WIDTH)})).rgb;
}

/** The sea under the boat runs. The boat, and the lantern in front, do not. */
vec2 water(vec2 q) {
  float depth = smoothstep(0.352, 0.56, q.y);
  if (depth <= 0.0) return q;
  float boat = smoothstep(-0.012, 0.004, q.x - 0.645 - max(0.0, q.y - 0.335) * 0.55)
    * (1.0 - smoothstep(0.455, 0.475, q.y));
  vec2 near = (q - ${point(LANTERNS[1])}) / vec2(0.062, 0.05);
  float still = max(boat, 1.0 - smoothstep(0.8, 1.2, length(near)));
  vec2 mid = (q - ${point(LANTERNS[0])}) / vec2(0.045, 0.034);
  still = max(still, 1.0 - smoothstep(0.8, 1.2, length(mid)));
  float run = sin(q.y * 260.0 - clock * 1.7 + sin(q.x * 34.0 + clock * 0.6) * 1.6)
    + 0.6 * sin(q.y * 143.0 + clock * 1.1 + q.x * 22.0);
  return q + vec2(run * 0.0021, run * 0.0007) * depth * (1.0 - still) * moving;
}

vec3 her(vec2 q, vec3 c, sampler2D painting) {
  if (lids > 0.99) return c;
  float shut = 1.0 - lids;
${EYES.map(
  (at) => `  {
    vec2 at = ${point(at)};
    vec3 fur = paint(painting, at - vec2(0.0, ${float(EYE.ry * 1.9)}));
    c = mix(c, fur, smooth3((1.45 - eye(q, at, 1.0)) * 4.0) * shut);
    c *= 1.0 - smooth3((1.2 - eye(q, at + vec2(0.0, ${float(EYE.ry * 0.3)}), 0.2)) * 3.0) * 0.85 * shut;
  }`,
).join("\n")}
  return c;
}

vec3 scene(sampler2D painting, vec3 fit, float isHer, vec2 px) {
  vec2 q = fit.xy + px / fit.z;
  if (isHer < 0.5) return paint(painting, q);
  float lit = step(0.0, sinceMoon);
  // The picture arrives a little close and leans back.
  float zoom = 1.0 + 0.06 * (1.0 - outQuart(sinceMoon / 2.0)) * lit;
  vec2 seenAt = MOON + (q - MOON) / zoom;
  float light = lamps(q);
  vec3 c = her(seenAt, paint(painting, water(seenAt)), painting);
  // The moon first, then its light over the water, the hills and her.
  float disc = ${float(MOON.radius)} * (0.55 + 0.5 * outQuart(sinceMoon / 0.3));
  float spread = 1.0 - pow(1.0 - clamp((sinceMoon - 0.14) / 1.9, 0.0, 1.0), 2.6);
  float edge = disc + (1.2 - disc) * spread;
  float softness = ${float(MOON.radius)} * (0.12 + 2.2 * spread);
  float seen = smooth3((edge - distance(q, MOON)) / softness + 0.5) * smooth3(sinceMoon / 0.14) * lit;
  float flash = exp(-max(0.0, sinceMoon) * 3.0) * 0.85;
  float breath = 1.0 + (light - 0.9) * 0.16 * moving * smoothstep(0.2, 0.9, light) * step(1.0, sinceMoon);
  // What is not lit is the page, not black, so the night has no edge.
  c = ground + (c - ground) * (light * (1.0 - seen) + seen * (1.0 + flash) * breath);
  float reach = max(0.12, lids);
${EYES.map(
  (at) => `  {
    float away = eye(q, ${point(at)}, reach);
    float inside = smooth3((1.16 - away) * 3.0);
    float halo = exp(-away * away * 0.32) * 0.26 * lids;
    c = mix(c, vec3(${EYESHINE.map((value) => float(value / 255)).join(", ")}), (inside + (1.0 - inside) * halo) * shine);
  }`,
).join("\n")}
  return c;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  vec3 c = scene(from, fitFrom, herFrom, px);
  if (turn > 0.0) {
    vec2 at = source * size;
    float farthest = length(max(at, size - at));
    float run = outQuart(turn);
    float softness = farthest * (0.14 + 0.5 * run);
    float seen = smooth3((run * (farthest + softness) - distance(px, at)) / softness);
    c = mix(c, scene(to, fitTo, herTo, px) * (1.0 + 0.35 * (1.0 - run)), seen);
  }
  vec2 share = px / size;
  // Where the words are, the picture is the page.
  float kept = mix(1.0, smoothstep(0.2, 0.52, share.x), words.x)
    * mix(1.0, 1.0 - smoothstep(0.42, 0.62, share.y), words.y);
  c = mix(ground, c, kept);
  // Half a step of noise, so the night has no bands in it.
  gl_FragColor = vec4(c + (hash(px) - 0.5) / 170.0, 1.0);
}`;
