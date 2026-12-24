import localFont from "next/font/local";

/**
 * Latin subsets of two open fonts (SIL OFL 1.1), kept in the repository so the
 * site builds, and loads, without a font host. See `app/fonts/README.md`.
 */

/** Running text and controls. One variable file covers every weight the site uses. */
export const fontSans = localFont({
  src: "../app/fonts/kunai-sans.woff2",
  weight: "400 700",
  variable: "--font-sans",
  display: "swap",
});

/** Headings only: condensed and very heavy, the lettering of a film poster. */
export const fontDisplay = localFont({
  src: "../app/fonts/kunai-display.woff2",
  weight: "900",
  variable: "--font-display",
  display: "swap",
  fallback: ["Impact", "Haettenschweiler", "Arial Narrow Bold", "sans-serif"],
  adjustFontFallback: false,
});

/** The terminal, commands and code. */
export const fontMono = localFont({
  src: "../app/fonts/geist-mono.woff2",
  weight: "400 700",
  variable: "--font-mono",
  display: "swap",
});

export const fontClassNames = [fontSans.variable, fontDisplay.variable, fontMono.variable].join(
  " ",
);
