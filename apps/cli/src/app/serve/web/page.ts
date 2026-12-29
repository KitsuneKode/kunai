import { THEMES } from "@kunai/design";

import playerStyle from "./player-controls.css" with { type: "text" };

const palette = THEMES["sumi-sakura"].palette;

/** Both the bundled phone and the dev server get the same semantic palette. */
export function phoneStyle(css: string): string {
  const colors = {
    ground: palette.bg,
    surface: palette.surface,
    raised: palette.surfaceActive,
    line: palette.line,
    ink: palette.text,
    dim: palette.muted,
    subtle: palette.textDim,
    sakura: palette.accent,
    anime: palette.typeAnime,
    series: palette.typeSeries,
    film: palette.typeMovie,
    ok: palette.ok,
    bad: palette.dangerText,
  };
  return (
    ":root{" +
    Object.entries(colors)
      .map(([name, value]) => "--" + name + ":" + value)
      .join(";") +
    "}" +
    css +
    playerStyle
  );
}

/** The empty page. `app.js` draws everything else once the phone is connected. */
export const pageHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="theme-color" content="${palette.bg}">
<meta name="color-scheme" content="dark">
<meta name="format-detection" content="telephone=no">
<title>Kunai</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/style.css">
</head>
<body>
<main id="view" tabindex="-1"></main>
<nav id="tabs" aria-label="Kunai" hidden></nav>
<section id="player" hidden aria-label="Player">
<div id="screen"><video id="video" controls playsinline preload="metadata"></video><div id="cover" role="status"></div><div id="skip"></div></div>
<div class="player-body"><div id="playing"></div><div id="episodes"></div></div>
</section>
<noscript>Kunai needs JavaScript turned on in this browser.</noscript>
<script src="/app.js" type="module"></script>
</body>
</html>
`;
