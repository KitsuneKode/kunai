import { gaitPose } from "../../../apps/docs/lib/fox-gait.ts";
// Articulated version of the model sheet, in 512px master coordinates.
import { CREAM, FUR, PLATE } from "./kanna-rig.mjs";
const { sin, cos, PI } = Math;
const tau = 2 * PI;
const group = (tr, s) => `<g transform="${tr}">${s}</g>`;
const at = (x, y, a, s) => group(`translate(${x} ${y}) rotate(${a})`, s);
const oval = (x, y, w, h, c = FUR) =>
  `<ellipse cx="${x}" cy="${y}" rx="${w}" ry="${h}" fill="${c}"/>`;
const path = (d, c = FUR) => `<path d="${d}" fill="${c}"/>`;
function ear(x, sign, angle, width = 1) {
  return at(
    x,
    -56,
    angle,
    group(
      `scale(${sign * width} 1)`,
      path("M-57 -8 C-50 -46 -11 -106 10 -110 C38 -115 55 -34 42 20 Q39 48 6 47 Q-63 42 -57 -8") +
        path(
          "M-26 -51 C-18 -67 -1 -91 10 -88 C22 -85 31 -39 28 -19 Q27 -14 22 -18 Q3 -36 -23 -43 Q-30 -45 -26 -51",
          CREAM,
        ),
    ),
  );
}
function eye(x, width, open, curve) {
  if (open <= 0.1)
    return at(
      x,
      0,
      0,
      `<path d="M-16 0 Q0 ${curve} 16 0" fill="none" stroke="${PLATE}" stroke-width="7" stroke-linecap="round"/>`,
    );
  return oval(x, 0, width, 19 * open, PLATE);
}
// Move the mask across the skull and foreshorten the far eye and ear.
function head({
  x = 324,
  y = 236,
  pitch = 0,
  turn = 0.56,
  left = 0,
  right = 0,
  open = 1,
  curve = 16,
  gaze = 0,
  mouth = 0,
  dart = false,
}) {
  const face = at(
    60 * turn,
    26 + gaze,
    0,
    group(
      `scale(${1 - 0.26 * Math.abs(turn)} 1)`,
      path("M-89 26 C-87 5 -63 26 -34 14 Q0 0 34 14 C63 26 87 5 89 26 C93 79 -93 79 -89 26", CREAM),
    ) +
      eye(-54 + 12 * turn * turn, 13, open, curve) +
      eye(54 - 12 * turn * turn, 13 - 4 * Math.abs(turn), open, curve) +
      at(17 * turn, 19, 0, path("M-12 -2 C-12 -10 12 -10 12 -2 C12 9 -12 9 -12 -2", PLATE)),
  );
  return at(
    x,
    y,
    pitch,
    ear(70 + turn * 3, 1, right, 1 - 0.2 * turn) +
      ear(-70 + turn * 24, -1, left) +
      path(
        "M-130 19 C-130 -46 -75 -105 0 -105 C75 -105 130 -46 130 19 C130 76 75 104 0 104 C-75 104 -130 76 -130 19",
      ) +
      face +
      (mouth > 0 ? oval(83 * turn, 69 + gaze, 12 * mouth, 17 * mouth, PLATE) : "") +
      (dart
        ? at(
            66,
            67,
            -6,
            path("M-57 -15 L-37 -15 -22 -5 H42 V5 H-22 L-37 15 H-57 L-47 0Z", PLATE) +
              path("M39 -9 L80 0 39 9Z", FUR) +
              path("M-8 -6 Q5 4 18 -6Z", CREAM),
          )
        : ""),
  );
}
const tail = (x, y, angle, size = 1) =>
  at(
    x,
    y,
    angle,
    group(
      `scale(${size})`,
      path(
        "M15 -11 C-8 -11 -10 -42 -14 -77 C-21 -146 -94 -170 -126 -158 C-145 -151 -118 -136 -128 -97 C-148 -14 -104 38 -42 35 Q-5 34 15 12Z",
      ),
    ),
  );
const bib = (x, y) =>
  at(
    x,
    y,
    0,
    path("M-25 -16 C-37 0 -46 28 -27 22 Q-20 44 0 50 Q20 44 27 22 C46 28 37 0 25 -16Z", CREAM),
  );
// The end of the paw defines contact with the ground.
function leg(x, y, reach, lift, bend = 0) {
  const foot = x + reach,
    floor = 456 - lift;
  return (
    `<path d="M${x} ${y} Q${x + bend} ${Math.min(y + 49, 433)} ${foot} ${floor - 23}" stroke="${FUR}" fill="none" stroke-linecap="round" stroke-width="46"/>` +
    oval(foot + 6, floor - 19, 27, 19)
  );
}
function walk(t, dart = false) {
  const pose = gaitPose(t),
    y = 365 + pose.bodyY * (dart ? 2.6 : 1.6);
  function step(front, near) {
    const p = (t + (front === near ? 0 : 0.5) + (front ? 0 : 0.05)) % 1;
    const swing = Math.max(0, (p - 0.55) / 0.45);
    const reach = 37 * (p < 0.55 ? 1 - (2 * p) / 0.55 : -cos(PI * swing));
    const lift = sin(PI * swing);
    return leg(
      (front ? 316 : 197) + (near ? -6 : 6),
      y,
      reach,
      (dart ? 44 : 32) * lift,
      (front ? -28 : 35) * lift,
    );
  }
  return (
    tail(188, y + 8, pose.tail * 0.82 - 3) +
    step(true, false) +
    step(false, false) +
    oval(255, y - 9, 101, 54) +
    step(false, true) +
    step(true, true) +
    bib(340, y - 26) +
    head({
      x: 337,
      y: y - 129 + pose.headY * 2,
      pitch: pose.headPitch,
      left: pose.earNear,
      right: pose.earFar,
      turn: 0.78,
      dart,
    })
  );
}
function seated({ bob = 0, wag = 0, bat: swipe, ...face }) {
  return (
    tail(212, 397, wag, 0.97) +
    oval(252, 370 + bob, 103, 79 - bob) +
    oval(191, 404, 60, 49) +
    oval(263, 410, 33, 46) +
    (swipe ? leg(324, 365, ...swipe) : oval(324, 409, 30, 47)) +
    bib(303, 350 + bob) +
    head({ x: 292, y: 242 + bob, ...face })
  );
}
const curl = (rise) =>
  path(`M104 395 C145 ${324 - rise} 284 ${324 - rise} 358 442 Q176 473 104 395`);
function sleep(t, open = 0) {
  const rise = (1 - cos(tau * t)) * 4;
  return (
    oval(249, 365 - rise, 161, 91 + rise) +
    oval(360, 422, 51, 34) +
    head({ x: 306, y: 315 - rise * 0.7, turn: 0.08, open, left: -56, right: 4, pitch: -4 }) +
    curl(rise)
  );
}
const ease = (t) => (1 - cos(PI * Math.max(0, Math.min(1, t)))) / 2;
const pulse = (t) => sin(PI * t) ** 2;

// Hip and shoulder heights can diverge for a bow or a landing. The spine
// connects them even as she stretches out or settles onto her haunches.
function body({
  hip = 365,
  shoulder = 365,
  back = 197,
  front = 316,
  tailAngle = 0,
  tailSize = 1,
  hind = [0, 0],
  fore = [0, 0],
  otherHind,
  otherFore,
  sit: seatedAmount = 0,
  unroll = 1,
  ...face
} = {}) {
  const slope = Math.atan2(shoulder - hip, front - back);
  const spine = at(
    (back + front) / 2,
    (hip + shoulder) / 2 - 9,
    (slope * 180) / PI,
    oval(0, 0, Math.hypot(front - back, shoulder - hip) / 2 + 46, 54),
  );
  return (
    tail(back - 9, Math.min(hip + 8, 395), tailAngle, tailSize * unroll) +
    leg(back + 6, hip, ...(otherHind ?? hind)) +
    leg(front + 6, shoulder, ...(otherFore ?? fore)) +
    spine +
    oval(back, hip, 46 + 14 * seatedAmount, 47) +
    leg(back - 6, hip, ...hind) +
    leg(front - 6, shoulder, ...fore) +
    bib(front + 24, shoulder - 26) +
    head({ x: front + 21, y: shoulder - 129, turn: 0.78, ...face })
  );
}
function run(t) {
  // Two short, staggered contacts, gathering the legs under the chest
  // and opening out in flight. The raised hips lead the shoulders.
  function paw(phase, front) {
    const p = (phase + 1) % 1;
    const swing = Math.max(0, (p - 0.32) / 0.68);
    const lift = sin(PI * swing);
    return [
      60 * (p < 0.32 ? 1 - (2 * p) / 0.32 : -cos(PI * swing)),
      lift * (front ? 53 : 42),
      (front ? -39 : 42) * lift,
    ];
  }
  const bob = cos(tau * (t - 0.16));
  return body({
    hip: 349 - 18 * bob,
    shoulder: 349 + 18 * bob,
    hind: paw(t + 0.5, false),
    otherHind: paw(t + 0.4, false),
    fore: paw(t, true),
    otherFore: paw(t - 0.1, true),
    pitch: 7 * sin(tau * t),
    left: -38 + 10 * bob,
    right: -22 + 6 * bob,
    tailAngle: -24 + 10 * bob,
    tailSize: 0.82,
  });
}
function sit(t) {
  const s = ease(t * 1.2);
  return body({
    hip: 365 + 39 * s,
    back: 197 + 6 * s,
    front: 316 - 16 * s,
    shoulder: 365 - 12 * s,
    sit: s,
    hind: [35 * s, 0],
    fore: [23 * s, 0],
    otherFore: [-37 * s, 0],
    tailAngle: 7 * sin(tau * t),
    x: 337 - 45 * s,
    y: 236 + 10 * s + 16 * pulse(t),
    pitch: 9 * pulse(t),
    turn: 0.78 - 0.22 * s,
  });
}
// Play wake backwards to lie down. Its first frame is also sleep frame 00.
function wake(t) {
  const up = ease((t - 0.1) * 2.4),
    stand = ease((t - 0.62) * 2.64);
  const stretch = up - stand;
  const unroll = ease((t - 0.07) * 3.1);
  if (t === 0) return sleep(0);
  return (
    group(
      `translate(249 456) scale(${1 - unroll} ${1 - unroll}) translate(-249 -456)`,
      oval(249, 365, 161, 91) + oval(360, 422, 51, 34),
    ) +
    body({
      unroll,
      hip: 404 - 39 * up - 26 * stretch,
      back: 197 - 9 * stretch,
      shoulder: 404 - 39 * stand,
      front: 306 + 10 * stand,
      hind: [-18 * stretch, 0],
      fore: [100 * stretch, 0],
      otherFore: [64 * stretch, 0],
      tailAngle: 19 * stretch,
      left: -56 * (1 - up),
      right: 4 * (1 - up),
      pitch: -4 * (1 - up) - 7 * stretch,
      open: 0.65 * ease(t * 5) + 0.35 * stand,
      x: 306 + 31 * up,
      y: 315 - 79 * stand + 12 * stretch,
      turn: 0.08 + 0.7 * up,
    }) +
    group(`translate(179 429) scale(${1 - unroll}) translate(-179 -429)`, curl(0))
  );
}
function look(direction) {
  return (t) => {
    const k = ease(t * 1.22),
      v = direction === "up" ? -1 : direction === "down" ? 1 : 0;
    const h = direction === "left" ? -1 : direction === "right" ? 1 : 0;
    return seated({
      bob: 4 + v * 12 * k,
      pitch: v * 19 * k + 2 * h * k,
      turn: 0.56 + (h < 0 ? -1.4 : h * 0.36) * k,
      gaze: v * 13 * k,
      left: -9 * pulse(t),
      right: 6 * pulse(t),
      x: 292 + 26 * h * k,
      wag: 4 * sin(PI * t),
    });
  };
}
function pounce(t) {
  const launch = ease((t - 0.16) * 4),
    land = ease((t - 0.55) * 4.5);
  const air = launch - land;
  const crouch = ease(t * 6) - launch + land - ease((t - 0.79) * 5);
  const pitch = sin(tau * (t - 0.03));
  return at(
    0,
    -68 * air,
    0,
    body({
      hip: 365 + 30 * crouch,
      shoulder: 365 + 40 * crouch,
      x: 337 + 14 * air,
      y: 236 + 69 * crouch + 22 * air,
      pitch: 12 * crouch - 9 * pitch,
      fore: [62 * air, 38 * air],
      otherFore: [39 * air, 55 * air],
      hind: [-53 * air, 11 * air],
      otherHind: [-28 * air, 21 * air],
      left: -39 * air - 23 * crouch,
      right: -31 * air,
      tailAngle: 12 * crouch - 19 * air,
      tailSize: 1 - 0.15 * air,
      open: 1 - 0.7 * crouch,
    }),
  );
}
function sniff(t) {
  const nose = sin(3 * tau * t);
  return body({
    hip: 361,
    shoulder: 401,
    fore: [23, 0],
    otherFore: [-10, 0],
    hind: [-12, 0],
    y: 318 + nose * 5,
    x: 347 + 10 * sin(tau * t),
    pitch: 35 + 5 * nose,
    turn: 0.83,
    left: -42,
    right: -26,
    tailAngle: 11 + 7 * cos(tau * t),
  });
}
function peek(t) {
  const lift = ease(t * 1.45);
  return (
    `<clipPath id="edge"><rect width="512" height="432"/></clipPath><g clip-path="url(#edge)">${head({ x: 256, y: 515 - 159 * lift, turn: 0.12 + 0.22 * lift, pitch: -4 * lift })}</g>` +
    oval(183, 434, 34, 22) +
    oval(335, 434, 34, 22)
  );
}
function bat(t) {
  const wind = ease(t * 4),
    hit = ease((t - 0.25) * 5),
    back = ease((t - 0.48) * 2);
  const lift = wind - back;
  return seated({
    pitch: 9 * lift,
    x: 292 + 28 * (hit - back),
    wag: 10 * lift,
    bat: [127 * (hit - back), 98 * lift - 42 * (hit - back), -14 * lift],
  });
}
function yawn(t) {
  const y = pulse(t),
    mouth = pulse(t) ** 2;
  return seated({
    pitch: -15 * y,
    gaze: -12 * y,
    open: 1 - Math.min(1, y * 2),
    mouth,
    left: -23 * y,
    right: 15 * y,
    bob: 10 * y,
  });
}
function celebrate(t) {
  const hop = pulse(t),
    lift = 46 * hop;
  return at(
    0,
    -lift,
    0,
    body({
      fore: [20 * hop, 46 * hop],
      otherFore: [-9 * hop, 29 * hop],
      hind: [-14 * hop, 8 * hop],
      tailAngle: 15 * sin(tau * t),
      left: -11 * hop,
      right: 8 * hop,
      open: 1 - Math.min(1, hop * 2),
      curve: -16,
      pitch: -6 * hop,
    }),
  );
}
export const actions = {
  walk: [12, 14, true, (t) => walk(t)],
  idle: [
    20,
    5,
    true,
    (t, i) =>
      seated({
        bob: 4 * cos(tau * t),
        wag: 6 * sin(tau * t),
        open: i === 6 ? 0 : 1,
        left: { 13: -10, 14: -28, 15: 5 }[i] ?? 0,
      }),
  ],
  sleep: [12, 4, true, (t) => sleep(t)],
  happy: [
    12,
    12,
    true,
    (t) =>
      seated({
        open: 0,
        curve: -18,
        pitch: 7 * sin(tau * t),
        bob: 6 * cos(tau * t),
        wag: -3 + 17 * sin(2 * tau * t),
        left: -12 + 8 * sin(tau * t),
        right: 10,
      }),
  ],
  run: [12, 20, true, run],
  sit: [9, 12, false, sit],
  wake: [14, 10, false, wake],
  "look-up": [7, 12, false, look("up")],
  "look-down": [7, 12, false, look("down")],
  "look-left": [8, 12, false, look("left")],
  "look-right": [7, 12, false, look("right")],
  tilt: [
    9,
    10,
    false,
    (t) =>
      seated({
        pitch: 21 * ease(t * 1.5) - 5 * ease((t - 0.68) * 3),
        left: -21 * pulse(t),
        wag: -9 * pulse(t),
      }),
  ],
  pounce: [15, 16, false, pounce],
  carry: [12, 17, true, (t) => walk(t, true)],
  sniff: [16, 10, true, sniff],
  startled: [
    10,
    14,
    false,
    (t) => {
      const k = ease(t * 4) - ease((t - 0.3) * 1.6);
      return seated({
        bob: -32 * k,
        x: 292 - 18 * k,
        open: 1 + 0.33 * k,
        turn: 0.56 - 0.24 * k,
        left: -27 * k,
        right: 21 * k,
        wag: 13 * k,
      });
    },
  ],
  sad: [
    9,
    9,
    false,
    (t) => {
      const k = ease(t);
      return seated({
        bob: 24 * k,
        left: -95 * k,
        right: 90 * k,
        open: 1 - 0.57 * k,
        gaze: 8 * k,
        wag: -15 * k,
      });
    },
  ],
  peek: [10, 12, false, peek],
  yawn: [14, 9, false, yawn],
  bat: [12, 15, false, bat],
  celebrate: [11, 14, false, celebrate],
};
export function render(action, i) {
  const [frames, , loop, draw] = actions[action];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">${draw(i / (frames - (loop ? 0 : 1)), i)}</svg>`;
}
