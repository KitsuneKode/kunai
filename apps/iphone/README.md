# Kunai for iPhone

All of Kunai on an iPhone, with no App Store page, no Apple developer account,
no computer and nothing to renew every week. It runs inside
[Scriptable](https://scriptable.app), a free app that runs scripts.

`dist/page.html` is Kunai itself: the page from `apps/cli/src/app/serve/web`,
the sources, the history and SQLite in one file. `src/host/Kunai.js` is the script
around it. A web page may not send a `Referer` or read another site's answer, and
the script can, so the script fetches for the page and keeps its files.

| Part                     | What it does                                                                |
| ------------------------ | --------------------------------------------------------------------------- |
| `src/host/Kunai.js`      | Fetches, keeps five files, updates itself, draws the widget                 |
| `src/page/bridge.ts`     | Questions from the page to the script, and the answers                      |
| `src/page/kunai.ts`      | Puts Kunai together without the terminal, mpv or downloads                  |
| `src/page/plain-file.ts` | Plays an MP4 or MKV whose site only answers Kunai, a piece at a time        |
| `src/page/stand-ins/`    | `bun:sqlite`, `node:crypto` and `node:fs` as far as those parts need them   |
| `src/signed-copy.ts`     | What the release workflow signs                                             |
| `check.js`               | One minute on a real iPhone: which of these things its Safari really allows |

It needs iOS 17.1 or newer. Older versions give a page no way to play video in pieces.

## Install

[kunai.kitsunekode.in/phone](https://kunai.kitsunekode.in/phone) has a button for each
step. It serves the script as a `.scriptable` file, which Scriptable adds.

Without the site: in Scriptable, tap `+`, paste this and tap the play button. It adds a script called
Kunai and opens it.

```js
const f = module.filename.replace(/[^/]+$/, "Kunai.js");
const c = FileManager.local().isFileStoredIniCloud(module.filename)
  ? FileManager.iCloud()
  : FileManager.local();
c.writeString(
  f,
  await new Request(
    "https://raw.githubusercontent.com/KitsuneKode/kunai/iphone-page/Kunai.js",
  ).loadString(),
);
Safari.open("scriptable:///run/Kunai");
```

For an icon on the Home Screen, open
[kunai.kitsunekode.in/phone/open](https://kunai.kitsunekode.in/phone/open) in Safari and add that
page. Do not use Add to Home Screen in the script's settings, or a Shortcut with Run Script: iOS
stops a script that a Shortcut started, and then nothing plays. For what you were watching, add a Scriptable widget and pick Kunai as its script.

## Try a private build on iPhone

Build the page and run `bun run apps/iphone/scripts/preview.ts` from the repository root.
Transfer **Kunai Preview.scriptable** from this app’s dist folder to Files, open it in
Scriptable and run **Kunai Preview** there. Keep the original script. The preview embeds
its own page, uses a separate library and web origin, and never checks for updates.
Removing the preview script leaves its test library in the separate kunai-preview folder.

Open **Sources** to choose a downloaded video, paste a direct HTTPS media link from
your own server or open a YouTube search. Files stay local. YouTube handles its own
playback. Private links play in the iPhone web view and open externally on paired pages.
The phone has no background download queue.

Check [the interface spec](INTERFACE.md) on a phone with text enlarged and VoiceOver on.
Try a rotation during playback, a swipe from the leading edge, dragging a sheet down
with the keyboard open, inline and system fullscreen, picture in picture if offered,
backgrounding, reopening and resuming. Check the regular Kunai library stayed separate.

## Build and try

```sh
bun run --cwd apps/iphone page   # dist/page.html, Kunai.js, version.txt
bun run --cwd apps/iphone test
```

Run `BROWSER=/path/to/chrome bun run --cwd apps/iphone test:interface` to build the page
and test the interface offline. The workspace pins playwright-core. Use an installed Chrome
or Chromium. The required CI test runs this on changes to the phone or its shared dependencies.
It simulates the disk and catalog, blocks outside requests and decodes a checked-in test clip.
At each viewport the log records an empty and a cached Home. File and SQLite startup,
runtime readiness and Home visibility are milliseconds since page navigation. The play
request and first displayed frame are milliseconds since tapping Play. These timings cover
the browser and fixture, without a live provider or Scriptable disk. The separate Mac
simulator script uses live sites.

The fixture is a minute of solid navy with two silent audio tracks tagged Hindi and Japanese.
Only regenerating it needs FFmpeg. From the repository root, run

```sh
ffmpeg -y -f lavfi -i color=c=navy:s=320x180:r=8:d=60 \
  -f lavfi -i anullsrc=r=44100:cl=stereo:d=60 -map 0:v -map 1:a -map 1:a \
  -metadata:s:a:0 language=hin -metadata:s:a:1 language=jpn -c:a aac \
  -c:v libx264 -threads 1 -g 8 -movflags faststart apps/iphone/test/simulator/dual-audio.mp4
```

Released phones take their files from the `iphone-page` branch. When Kunai closes, the script reads
`kunai.signed` there. If its number is higher than the one the phone has, it fetches
`page.html` and `Kunai.js`, and uses them from the next start only when the release key signed
them. `version.txt` is for scripts from before that check.

The check is `src/host/signature.ts`. After a change to it, run `bun run signature`, which
packs it into `signature.min.js`. It stands after the script in every copy.

## Publish

Run the `iPhone release` workflow on `main` and approve it. It builds the page, signs it
with the release key and puts it on `iphone-page` with `kunai.signed`: the signature, a
number that only goes up, and the SHA-256 of `page.html` and `Kunai.js`.
