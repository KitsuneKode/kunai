# Kunai 0.6.0

Released 2026-12-25

Kunai now plays on your phone, and VLC works on a Mac.

Open Kunai on a phone over your Wi-Fi, or put it on an iPhone by itself from kunai.kitsunekode.in/phone. VLC has Kunai's own menu, and updates download only what changed.

Press `?` in VLC for Kunai's menu: copy a link to this moment, pick another source, quality or episode, switch between sub and dub, reload, or turn automatic skipping off. An automatic skip now counts down from three on the picture first, as it does in mpv.

The phone page now plays in Firefox and other browsers that cannot open these streams by themselves.

`kunai serve --wifi` opens Kunai in the browser of an iPhone, iPad or Android phone. Scan the code in the terminal, then search, pick an episode and watch. Your place is kept on both. Without `--wifi` the page stays on this computer.

Updates download only what changed since the last version, then build the new one from the program you have. The result is checked like a full download, and Kunai fetches the whole version if anything is off. This starts with the update after this one.

When a stream does not start on a phone, Kunai asks another source next. It used to try another file from the same slow one.

VLC opens on a Mac. Kunai started it with two settings that VLC for macOS does not have, so it closed again at once.

On a Linux machine with no running keyring, such as one you reach over SSH, you can now connect AniList and TMDB. Kunai keeps the login in a file only you can read, and no longer warns about tracker logins you never made.

An episode paused on one screen and finished on another keeps the newer place when the first player closes.

The next episode plays in the open window with mpv 0.37 and older, such as the one in Ubuntu 24.04. mpv refused Kunai's command there.
