import type { ThemePalette } from "../theme-types";

/**
 * Sumi Sakura — the terminal translation of the website's Sumi & Sakura skin.
 *
 * The web skin's authority is warm-neutral ink stone, not Ember Dusk's plum:
 * `#0b0b0a` canvas, `#131311` / `#1b1b19` / `#252522` elevation, `#f5f3ee`
 * paper-white text, `#6b6861` control edges, and sakura `#ff8fb0` used rarely
 * as the brand mark. Those values are carried over directly where terminal
 * surfaces map one-to-one. The terminal needs one more readable text tier than
 * the website's four-step editorial ramp, so `dim` carries the website's
 * `#a5a29a` step while `textDim` and `muted` are lifted just enough to preserve
 * Kunai's APCA body/label floors on selected rows and small terminal text.
 *
 * Status and media-kind hues intentionally keep the shared Kunai semantic
 * meaning; warning and info are only lightness-lifted so they remain readable
 * on the neutral selection surface. Sumi changes the canvas and hierarchy; it
 * does not fork what success, warning, danger, info, or type hues mean.
 */
export const sumiSakuraPalette: ThemePalette = {
  scrim: "#060605",
  bg: "#0b0b0a",
  surface: "#131311",
  surfaceElevated: "#1b1b19",
  surfaceActive: "#252522",
  raised: "#302f2c",
  line: "#32302b",
  lineSoft: "#242321",
  lineStrong: "#55524c",
  lineControl: "#6b6861",

  accent: "#ff8fb0",
  accentSoft: "#ffc6d8",
  accentDeep: "#d85f86",
  accentDim: "#7f3d52",
  accentGlow: "rgba(255,143,176,0.10)",
  accentFill: "#2a171c",

  ok: "#54d6a0",
  okDim: "#3a9a78",
  okFill: "#10251f",
  warn: "#f7a44f",
  warnDim: "#b06f28",
  warnFill: "#2b1f12",
  danger: "#ff5d5d",
  dangerDim: "#a02b2b",
  dangerFill: "#2f1515",
  dangerText: "#ff9791",
  info: "#6cbcff",
  infoDim: "#3c7fbf",
  infoFill: "#10202e",
  milestone: "#6d85f6",
  milestoneDim: "#39467f",
  milestoneFill: "#151a32",
  milestoneText: "#9db2ff",

  text: "#f5f3ee",
  textDim: "#cfccc4",
  muted: "#bab7af",
  dim: "#a5a29a",
  faint: "#3c3934",

  typeAnime: "#d885f1",
  typeSeries: "#4ad0cf",
  typeMovie: "#ebc95c",
  typeVideo: "#b4dc6a",
  typeMixed: "#a69faa",
  heatRamp: ["#252522", "#59303c", "#96455c", "#d85f86", "#ff8fb0"],
};
