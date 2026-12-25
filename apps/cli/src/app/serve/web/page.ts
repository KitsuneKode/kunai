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
<nav id="tabs" aria-label="Kunai" hidden></nav>
<section id="player" hidden aria-label="Player">
<div id="screen"><video id="video" controls playsinline preload="metadata"></video><div id="cover" role="status"></div><div id="skip"></div></div>
<div id="playing"></div>
<div id="episodes"></div>
</section>
<noscript>Kunai needs JavaScript turned on in this browser.</noscript>
<script src="/app.js" type="module"></script>
</body>
</html>
`;
