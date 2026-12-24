/** The empty page. `app.js` draws everything else once the phone is connected. */
export const pageHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0b0b0a">
<meta name="color-scheme" content="dark">
<meta name="format-detection" content="telephone=no">
<title>Kunai</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/style.css">
</head>
<body>
<main id="view" tabindex="-1"></main>
<section id="player" hidden aria-label="Player">
<div id="screen"><video id="video" controls playsinline preload="metadata"></video><p id="cover" role="status"></p></div>
<div id="playing"></div>
</section>
<noscript>Kunai needs JavaScript turned on in this browser.</noscript>
<link rel="modulepreload" href="/parts.js">
<script src="/app.js" type="module"></script>
</body>
</html>
`;
