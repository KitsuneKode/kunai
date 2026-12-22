---
"@kitsunekode/kunai": minor
---

Redesign the terminal interface around full-screen artwork. Typing anywhere starts a search, and `/` opens every command.
Add Sumi Sakura, a neutral dark theme, and make it the default. Ember Dusk is still in `/theme`, and a theme you chose is kept.
Playback has its own screens: which source is being asked, a remote with the time left, a countdown you can start or stop, and what to watch after.
Kunai no longer hangs on "finding stream" when your chosen source is missing from this version. It says so, and `p` picks another.
There is no setup to finish any more. Kunai opens on the search field, stops first only when no video player is installed, and `/setup` shows what this computer has.
The usage question is asked once, when you quit, and shows the whole message.
