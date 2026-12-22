import localFont from "next/font/local";

/**
 * Latin subsets of three open fonts (SIL OFL 1.1), kept in the repository.
 *
 * Two of them are Japanese families that Google serves as about 120 files each.
 * Shipping the one Latin file per weight keeps the page light and lets the site
 * build without the network.
 */

/** Running text and controls. */
export const fontSans = localFont({
  src: [
    { path: "../app/fonts/zen-kaku-gothic-new-400.woff2", weight: "400" },
    { path: "../app/fonts/zen-kaku-gothic-new-500.woff2", weight: "500" },
    { path: "../app/fonts/zen-kaku-gothic-new-700.woff2", weight: "700" },
  ],
  variable: "--font-sans",
  display: "swap",
});

/** Headings only: one very heavy weight, the lettering of a film poster. */
export const fontDisplay = localFont({
  src: "../app/fonts/dela-gothic-one.woff2",
  weight: "400",
  variable: "--font-display",
  display: "swap",
});

export const fontMono = localFont({
  src: "../app/fonts/geist-mono.woff2",
  weight: "400 700",
  variable: "--font-mono",
  display: "swap",
});

export const fontClassNames = [fontSans.variable, fontDisplay.variable, fontMono.variable].join(
  " ",
);
