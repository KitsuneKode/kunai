import { tokens } from "@kunai/design";

import type { ShellStatus } from "./types";

// palette maps token values to the semantic property names used throughout
// app-shell (accent / ok / danger / line / …). Color encodes state or focus,
// never identity — see .docs/design-system.md.
//
// Entries are getters, not snapshots: `tokens` is a live view that
// `setDesignTheme` rewrites in place, so every render-time read picks up the
// active theme on the next Ink frame. Nothing in app-shell may hold a color
// at module scope — read palette.* inside render or helpers, like this file.
export const palette = {
  // ---- surfaces ----
  get bg() {
    return tokens.bg;
  },
  get surface() {
    return tokens.surface;
  },
  get surfaceElevated() {
    return tokens.surfaceElevated;
  },
  get surfaceActive() {
    return tokens.surfaceActive;
  },
  get scrim() {
    return tokens.scrim;
  },
  get raised() {
    return tokens.raised;
  },
  get line() {
    return tokens.line;
  },
  get lineSoft() {
    return tokens.lineSoft;
  },
  get lineStrong() {
    return tokens.lineStrong;
  },

  // ---- semantic accents (prefer these) ----
  get accent() {
    return tokens.accent;
  }, // focus · selection · brand · in-progress
  get accentSoft() {
    return tokens.accentSoft;
  },
  get accentDeep() {
    return tokens.accentDeep;
  }, // progress fill
  get accentDim() {
    return tokens.accentDim;
  },
  get accentFill() {
    return tokens.accentFill;
  },
  get ok() {
    return tokens.ok;
  }, // ready · complete · available
  get okDim() {
    return tokens.okDim;
  },
  get okFill() {
    return tokens.okFill;
  },
  get warn() {
    return tokens.warn;
  }, // caution · in-flight · aired-not-confirmed
  get warnDim() {
    return tokens.warnDim;
  },
  get warnFill() {
    return tokens.warnFill;
  },
  get danger() {
    return tokens.danger;
  }, // borders and art only: Lc 46 on the canvas is too dark to read as text
  get dangerDim() {
    return tokens.dangerDim;
  },
  get dangerFill() {
    return tokens.dangerFill;
  },
  get dangerText() {
    return tokens.dangerText;
  }, // real, actionable error, as text
  get info() {
    return tokens.info;
  }, // neutral-positive signal · cool counterweight
  get infoDim() {
    return tokens.infoDim;
  },
  get infoFill() {
    return tokens.infoFill;
  },
  get milestone() {
    return tokens.milestone;
  }, // series-complete glyph and fill; Lc 40 on the canvas, not for text
  get milestoneDim() {
    return tokens.milestoneDim;
  },
  get milestoneText() {
    return tokens.milestoneText;
  }, // series-complete, as text

  // ---- media-type hues ----
  get typeAnime() {
    return tokens.typeAnime;
  },
  get typeSeries() {
    return tokens.typeSeries;
  },
  get typeMovie() {
    return tokens.typeMovie;
  },
  get typeVideo() {
    return tokens.typeVideo;
  },
  get typeMixed() {
    return tokens.typeMixed;
  },

  // ---- text ramp ----
  get text() {
    return tokens.text;
  },
  get textDim() {
    return tokens.textDim;
  },
  get muted() {
    return tokens.muted;
  },
  get dim() {
    return tokens.dim;
  },
} as const;

/**
 * Words on a block of accent colour. With 16 colours the dark text turns grey
 * when bold, so the terminal's own background shows through as the letters.
 */
export function onAccent(fill: string = palette.accent) {
  if (fill === "") return { inverse: true };
  if (!fill.startsWith("#")) return { color: fill, inverse: true };
  return { color: palette.bg, backgroundColor: fill };
}

/**
 * The brand as it appears in chrome.
 *
 * The emoji, not a drawn kaomoji. A face built from Canadian syllabics reads
 * better in a font that has them and measures cleanly at 5 columns — but
 * coverage is not universal, and where the glyphs are missing the ears fall
 * back to backticks and the whole mark turns to noise. The emoji is the only
 * option that renders the same everywhere, which is what chrome needs.
 *
 * Kanna herself belongs in the surfaces that can host a real image — setup, the
 * summary, goodbye — not in a label that has to survive every font on every
 * platform. See `CompanionPet`.
 */
export const APP_LABEL = "🦊 Kunai";

export function statusColor(tone: ShellStatus["tone"] = "neutral"): string {
  switch (tone) {
    case "success":
      return palette.ok;
    case "warning":
      return palette.warn;
    case "error":
      return palette.dangerText;
    case "info":
      return palette.info;
    default:
      return palette.muted;
  }
}

/** The hue of the kind word, and of what belongs to that title on the page. */
export function contentTintColor(kind: "anime" | "series" | "movie" | "video"): string {
  if (kind === "anime") return palette.typeAnime;
  if (kind === "movie") return palette.typeMovie;
  if (kind === "video") return palette.typeVideo;
  return palette.typeSeries;
}

type Rgb = readonly [number, number, number];

function parseHexColor(hex: string): Rgb {
  const normalized = hex.replace("#", "");
  const value =
    normalized.length === 3
      ? normalized
          .split("")
          .map((c) => c + c)
          .join("")
      : normalized;
  const n = Number.parseInt(value, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function formatHexColor([r, g, b]: Rgb): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function mixRgb(left: Rgb, right: Rgb, ratio: number): Rgb {
  const t = Math.max(0, Math.min(1, ratio));
  return [
    left[0] + (right[0] - left[0]) * t,
    left[1] + (right[1] - left[1]) * t,
    left[2] + (right[2] - left[2]) * t,
  ];
}

function mixHexColors(leftHex: string, rightHex: string, ratio: number): string {
  return formatHexColor(mixRgb(parseHexColor(leftHex), parseHexColor(rightHex), ratio));
}

/** Stats-only paint-mix: intensity ramp brightness × media-type hue identity. */
export function statsHeatCellColor(intensityIndex: number, tintHex: string): string {
  if (intensityIndex <= 0) return heatColor(0);
  const intensity = heatColor(intensityIndex);
  if (!tintHex || !intensity) return "";
  const mixRatio = 0.28 + (intensityIndex / 4) * 0.52;
  return mixHexColors(tintHex, intensity, mixRatio);
}

export function resolveStatsTintColor(input: {
  readonly kindFilter: "all" | "anime" | "series" | "movie" | "video";
  readonly mix: {
    readonly anime: number;
    readonly series: number;
    readonly movie: number;
    readonly video: number;
  } | null;
}): string {
  if (input.kindFilter !== "all") return contentTintColor(input.kindFilter);
  if (!input.mix) return palette.typeMixed;
  const total = input.mix.anime + input.mix.series + input.mix.movie + input.mix.video;
  if (total <= 0) return heatColor(0);
  const activeKinds = [
    input.mix.anime > 0,
    input.mix.series > 0,
    input.mix.movie > 0,
    input.mix.video > 0,
  ].filter(Boolean).length;
  if (activeKinds >= 2) {
    if (!palette.typeAnime || !palette.typeSeries || !palette.typeMovie || !palette.typeVideo) {
      return "";
    }
    let blended = parseHexColor(palette.typeAnime);
    blended = mixRgb(blended, parseHexColor(palette.typeSeries), input.mix.series / total);
    blended = mixRgb(blended, parseHexColor(palette.typeMovie), input.mix.movie / total);
    blended = mixRgb(blended, parseHexColor(palette.typeVideo), input.mix.video / total);
    return formatHexColor(blended);
  }
  if (input.mix.anime > 0) return palette.typeAnime;
  if (input.mix.series > 0) return palette.typeSeries;
  if (input.mix.video > 0) return palette.typeVideo;
  return palette.typeMovie;
}

const RATING_SHARES = [0, 0.3, 0.5, 0.74, 1] as const;

/** Episode ratings, in the hue of the show: 0 has no votes, 4 stands out. */
export function ratingColor(heat: number, tint: string): string {
  const share = RATING_SHARES[heat] ?? 0;
  if (share === 0) return heatColor(0);
  if (!tint.startsWith("#")) return heat > 1 ? tint : heatColor(heat);
  return mixHexColors(palette.surfaceActive, tint, share);
}

export function heatColor(rampIndex: number): string {
  const ramp = tokens.heatRamp;
  const clamped = Math.max(0, Math.min(ramp.length - 1, Math.trunc(rampIndex)));
  return ramp[clamped] ?? ramp[0];
}

export type SemanticTone = "neutral" | "info" | "success" | "warning" | "error";

/**
 * Single authority for tone → color across inline UI (badges, context strips,
 * section headers, detail lines). Restores the full semantic palette instead of
 * the old per-component maps that collapsed `info` to grey and mis-mapped
 * `warning` to rose. `info` is the cool counterweight; `warning` is amber.
 */
export function semanticToneColor(tone: SemanticTone | undefined): string {
  switch (tone) {
    case "info":
      return palette.info;
    case "success":
      return palette.ok;
    case "warning":
      return palette.warn;
    case "error":
      return palette.dangerText;
    default:
      return palette.muted;
  }
}

export function hotkeyLabel(key: string): string {
  // "glyph§letter" sentinel: show only the glyph, no brackets or letter
  const sentinelIdx = key.indexOf("§");
  if (sentinelIdx !== -1) {
    return key.slice(0, sentinelIdx);
  }
  return `[${key}]`;
}
