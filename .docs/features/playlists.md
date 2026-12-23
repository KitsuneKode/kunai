---
status: current
lastReviewed: "2026-12-23T07:38:27Z"
---

# Playlists

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Kunai playlists are durable, shareable taste artifacts. They are separate from the runtime queue.

Current command surface:

- `/playlists` opens durable saved playlists.
- `/playlist` and `/pl` are compatibility aliases for `/playlists`.
- `/up-next` opens the current playback order.

## Internal Storage

Durable playlist rows live in SQLite and store:

- playlist metadata
- item identity
- order
- optional notes
- provider hints

They do not store playback progress internally. Progress is projected from watch history when the UI needs it.

## Playing one

`/playlists` is a tab beside Up Next. Enter on a playlist plays the first title
you have not finished and lines the rest up behind it, in order; the row says
how far you are. `→` offers playing from the start, shuffling, adding it to Up
Next, renaming, saving to a file and deleting. "See what is in it" opens the
titles, where Enter plays from that point, `Shift+↑`/`Shift+↓` or a drag moves a title and
`Del` removes it. Moving, removing and deleting are undone with `Ctrl+Z`.

Playing a playlist never edits it: it copies the titles into Up Next.
`DurablePlaylistService` owns the changes and `PlaylistsRepository.reorderItems`
rewrites `sort_order` in one transaction.

## Import And Export

- "Save to a file" writes a playlist to Kunai's playlist exchange folder
- "Open a playlist file" reads one from the same folder
- "Save all as a playlist", in Up Next, keeps the current order

The exchange folder is `playlists/` under Kunai's app data directory.

Kunai playlist exports include:

- format/version
- playlist name
- item identity
- order
- provider hints
- optional progress percentage snapshot, projected from the playlist titles'
  history rows at export time (`exportDurablePlaylist` reads
  `historyRepository.listByTitleIds`; it used to pass no progress at all)

Exports must never include:

- raw stream URLs
- request headers
- cookies
- auth tokens
- local file paths

Imported unresolved items are inert until explicitly resolved. They must not autoplay from guesses or replace the current Up Next order.

Import creates the playlist metadata first, then inserts the ordered items in one transaction without per-item playlist scans. If item insertion fails, the item batch rolls back; the newly created empty playlist remains.

## Service Boundary

The durable playlist service creates playlist rows, appends identity-only items, and exports safe Kunai playlist documents. It projects progress from history at export or render time instead of copying mutable progress into playlist storage.

`add-to-playlist` must choose a specific durable playlist. It must not silently write to Watchlist. Watchlist has its own explicit actions and aliases.
