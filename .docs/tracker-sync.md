---
status: current
lastReviewed: "2026-11-28T18:35:25Z"
---

# Tracker Sync

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

How Kunai delivers watch state to AniList and TMDB, and what it deliberately
does not claim to do.

**Status: experimental.** The dedicated commands select the named tracker (and
disconnect only a connected tracker), but tracker sync remains withheld from a
release claim until a disposable-account smoke has exercised the production
container, SQLite outbox, restart recovery, and one remote mutation end to end.
Do not describe it as release-ready before that gate passes.

## Why the machinery exists

Two properties drive the whole design.

**A response can be lost after the remote applied it.** So every operation
records _desired state_ — "progress is 3", "this is on the watchlist" — never a
delta. Replaying desired state converges; replaying "toggle favourite" flips it
back. AniList only exposes `ToggleFavourite`, so the adapter reads membership
first and toggles only when the remote actually differs.

**Catalogue ids are bare integers.** `mal:1535`, `tmdb:1535` and `anilist:1535`
are three different shows. Identity is therefore explicit and tracker-native:
`SyncIdentity` carries `anilistId` or `tmdbId`, never a shared `id`, so a value
cannot reach the wrong tracker. Only complete positive decimals from a typed
external id or a matching namespace prefix resolve — bare numerics and foreign
namespaces do not.

## Which tracker gets a list change

`resolveMirrorTargets` in `apps/cli/src/services/sync/mirror-targets.ts` is the
one place that answers this, and every list surface routes through it.

- **AniList wins when it resolves.** Anime reaches the shell as a TMDB row typed
  `series` — the anime-ness rides on a separate flag — so both resolvers can
  succeed for the same show. Writing to both would file one title in two
  accounts from a single keypress, and AniList is where anime progress,
  favourites and lists actually live.
- **TMDB covers what AniList does not catalogue**: films and non-anime series.
- **Lane is never a precondition for AniList.** An `anilist:` title id or an
  explicit `externalIds.anilistId` is unambiguous on its own, and what it
  resolves to is anime by definition.
- **Enrichment is a fallback, not a step.** A row that already carries the right
  id resolves with no cache read and no network. Only a title that would
  otherwise mirror nowhere pays for `CatalogIdentityService.enrich`, which
  degrades to "no ids" rather than throwing.
- **Zero targets is a reportable outcome.** "Saved locally, addressable by no
  tracker" is recorded to diagnostics and said in the surface's own message —
  it is the one result the user cannot infer from the list itself.

Callers pass resolved identities to `enqueueListMembershipIfEnabled` /
`enqueueFavoriteMembershipIfEnabled`. Those methods deliberately do **not**
accept a title: resolution is async and belongs to whoever owns the keypress.
They reject intent before persistence unless the adapter is enabled, list sync
is opted in, and the resolved identity is proven.

## Capabilities

Declared by each adapter and read by callers; never restated.

|                      | AniList          | TMDB   |
| -------------------- | ---------------- | ------ |
| Episode progress     | yes              | **no** |
| Watchlist membership | yes (`PLANNING`) | yes    |
| Favourite membership | yes              | yes    |
| Pull remote lists    | no               | no     |
| Ratings              | no               | no     |

TMDB v3 has no episode-progress endpoint. A progress operation addressed to it
is dead-lettered before any request, because no retry can make it succeed.

AniList progress is **cour-relative**. Cour 2 episode 3 is absolute 27, and
sending 27 would jump the entry 24 episodes ahead — so an absolute-only number
resolves to nothing rather than being guessed at.

A progress operation describes **one episode**; AniList's list status describes
**the title**. The adapter reads the entry and the episode count first, and
`decideAniListProgressWrite` (`services/sync/anilist-progress-policy.ts`)
decides the write:

- `COMPLETED` only when the finished episode is the title's last. An unknown
  episode count (still airing, unannounced) never completes a title.
- A title already `COMPLETED` on AniList is not written — re-watching an early
  episode would otherwise demote it to `CURRENT` and wind progress back.
- `REPEATING` stays `REPEATING` while progress advances, and completes at the
  last episode.
- Progress never moves backward: an entry already at or past the episode is
  left alone unless this write completes the title.

A skipped write is `ok` with the reason as detail, so the row completes.

## Delivery

`SyncService` owns a SQLite outbox in the data DB (`sync_outbox`, data migration
`029`). Callers enqueue and return; nothing waits on a remote call.

- **Claim ownership.** Each row has a monotonic `generation` and, while in
  flight, a unique `claim_token`. Every terminal transition is guarded on
  `(id, generation, claim_token, state = 'claimed')`, so a completion arriving
  after the user changed their mind reports `superseded` instead of deleting the
  newer payload.
- **Lease recovery.** `claimDue()` reclaims expired claims and hands out the next
  batch in one transaction. A killed process's claim ages out and the row is
  redelivered with a new token and the same generation. `needs-reauth` and
  `dead-letter` rows are never reclaimed — they are waiting on a person.
- **One bounded drain.** Exactly one drain is active; duplicate callers join it. An
  awaited `syncNow()` arriving mid-drain returns `already-running` rather than
  that batch's summary, because its rows were enqueued after the batch was
  claimed. It walks batches beyond the first 25 up to a fixed operation budget;
  disabled rows are held briefly so they cannot repeatedly occupy every claim.
- **Self-waking retries.** A request arriving during an active drain latches a
  continuation, hitting the operation budget schedules another bounded drain,
  and future retry/rate-limit timestamps schedule the earliest durable wake.
  Shutdown cancels that timer before SQLite closes.
- **Live config.** The gate is re-read immediately before every external
  mutation, so disabling a tracker stops the very next write. Queued work is
  released untouched — not delivered, not discarded, and attempts unchanged.
- **Outcomes decide transitions.** `network`/`remote` retry with bounded
  exponential backoff; `mapping`/`invalid` dead-letter; cancellation releases the
  claim with attempts unchanged, so an orderly quit cannot walk a row toward
  dead-letter.

## Auth

Both trackers fail closed. Availability is resolved once in the container and
injected, so adapters and settings read one decision rather than each
interpreting the environment.

**AniList** needs no configuration. Kunai ships an application id and the
loopback callback registered against it, so connecting is one approval in a
browser.

The flow is the **implicit grant**: `authorize?client_id=…&response_type=token`.
Kunai also sends a cryptographically random `state` and requires the callback
to return the exact value before accepting a token. AniList's public implicit
grant guide does not document `state`; the authorize endpoint preserves it
through the login redirect, but callback echo remains part of the disposable
account live gate. The token comes back in the redirect fragment, so there is
no token endpoint to authenticate against and Kunai ships no client secret. A
client id is not a secret; it travels in every authorization URL the user's
browser visits.

Because the fragment is never sent to a server, the callback serves a bridge
page that reads `location.hash` and hands it back over same-origin loopback,
then rewrites the address bar so the token never enters browser history.

Two consequences of AniList registering exactly one redirect URL per
application, and the implicit grant ignoring any `redirect_uri` sent with the
request:

- The loopback port is fixed. A busy port is a dead end, reported as one —
  another port cannot match the registration.
- The listener is single-use, bound for one attempt, and torn down immediately.
  Missing or wrong state is refused, preventing a different browser attempt
  from substituting its token into the pending connection.

The refresh token AniList would return on the code grant does not exist here.
Access tokens last a year.

`KUNAI_ANILIST_CLIENT_ID` overrides the shipped application. Doing so means a
different registration, so `KUNAI_ANILIST_REDIRECT_URI` becomes required rather
than inheriting the shipped one — which the other application would reject with
nothing useful to say about why. The redirect URI must be `http`, a loopback
host, an explicit port, and exactly `/callback`.

**TMDB** keys are owned by `services/catalog/tmdb-proxy.ts`. The shipped key is
Kunai's own when release CI injects one at build time (`KUNAI_TMDB_BUILD_KEY` →
`KUNAI_BUNDLED_TMDB_API_KEY`, see `bundledTmdbKeyDefine`); no borrowed public
key ships anymore, so a build without that secret is keyless until the user
configures one. `KUNAI_TMDB_API_KEY` overrides the injected key, for sync and
for catalog requests alike.
The **TMDB key** setting (`tmdbApiKey`, Settings → Accounts, kept in the OS
credential vault) is catalog-only: it accepts a v3 API key or a v4 read
access token, sends catalog requests to TMDB directly before the keyless
mirrors, and a key TMDB refuses (401) is set aside for 10 minutes while the
shipped key and mirrors serve. Sync keeps the env/shipped key, because a TMDB
session belongs to the key that created it.
For sync, an explicitly empty or placeholder override fails closed rather than
silently falling back; catalog requests treat a blank value as unset, because
the proxy hosts need no key and failing closed there would blank search.

Connecting mints a request token, opens the approval page, then **polls**
`authentication/session/new` until TMDB stops answering `401`. There is no
callback for a device-style flow, so session creation is itself the approval
check — and the poll is what makes it work inside the Ink shell, which owns
stdin in raw mode and would never deliver a keypress to a listener.

Two things about the v3 write path are easy to get wrong, and both were:

- **Auth is query-string, not headers.** `api_key` and `session_id` are query
  parameters. Bearer auth belongs to v4 and takes a read access token, not the
  32-character v3 key; there is no `X-Session-Id` header in the API at all.
  Credentials in URLs are the trade-off, so `api_key` and `session_id` are both
  in `SENSITIVE_QUERY_KEYS` and the adapter logs no URLs.
- **`/account/{account_id}/…` takes the numeric id.** The username is stored
  separately, for display only. A stored identity from before that split is
  repaired by `refreshIdentity()` on the next start rather than forcing the user
  to reconnect.

## Privacy

Tokens live in the OS credential vault when one is reachable — macOS Keychain
(writes use `security -i` over stdin), Windows Credential Manager (WinRT
PasswordVault), or Linux Secret Service (`secret-tool`). Windows prefers inbox
PowerShell and checks store, read-back and delete before selecting a vault. A
failed probe reports the file fallback. Kunai selects the platform backend with
`KUNAI_CREDENTIAL_BACKEND` as an override. One vault entry per tracker
(`anilist.tokens`, `tmdb.tokens`) holds the credential JSON blob. When the native keyring is unavailable, tracker tokens remain in the
owner-only `sync-tokens.json` store. The file vault uses `secrets.json` for
entries written through the vault port. Linux waits for the bounded Secret Service probe
(up to three seconds) before selecting a backend. A separate short fallback
timer must not redirect a slow but healthy keyring to a different credential
store. The first launch on a vault-capable machine
migrates `sync-tokens.json` write → read-back → compare → delete, restart-safe
and idempotent. Token-store mutations stay serialized. Native vault patches
write or delete only the explicitly targeted tracker key, without reading or
rewriting the other tracker. Malformed or unavailable unrelated credentials
therefore remain untouched during connect and disconnect. An explicit clear
still removes both trackers. Full-set reads propagate vault access failures;
the file backend retains its read/merge/write path. The
same vault lane holds `videasy.sessionToken`, `tmdb.apiKey`, `wyzie.apiKey`,
`youtube.poToken`, and `providerRelay.token` (read in parallel at boot), each
verified via write → read-back → compare before being scrubbed from
`config.json` at the persistence boundary while the in-memory config keeps
serving it. When no native vault backend is available (`file` fallback), those
fields remain in `config.json`.

Dead-letter diagnostics are bounded (64-char code, 256-char detail) and never
contain payload JSON, since an unparseable row is the likeliest to hold
something that must not be recorded. The OAuth completion page shown in the
browser echoes no code or state. TMDB credentials travel in query parameters,
not headers, so the adapter redacts the full URL before diagnostics or logs can
observe it.

## Recovery

- Reconnecting a tracker calls `resumeAfterReauth(trackerId)`, which returns rows
  parked on that tracker's credentials to pending without touching another
  tracker or any generation.
- Disabling sync preserves queued work rather than dropping it.
- Disposal settles sync before storage closes: scheduler drain → sync shutdown →
  token-store idle → diagnostics flush → data DB → cache DB. A drain still
  holding a claim would otherwise fault on a closed handle.

To remove Kunai's access entirely: disconnect in Kunai, then revoke the
application from your AniList account settings and delete the session from your
TMDB account settings. Deleting `configDir/sync-tokens.json` removes the local
credentials but does not revoke anything remotely.

The token store never invents an empty snapshot. Only an absent file reads as
"no tokens"; any other read fault (permissions, a directory in its place, I/O)
rejects, so no patch proceeds and nothing is overwritten. If the file holds
something that is not a JSON object, Kunai quarantines it aside as
`sync-tokens.json.corrupt-<ts>.json` before starting fresh, and refuses to write
if that move fails. Each tracker record is shape-checked on its own: an invalid
AniList or TMDB record reads as disconnected without taking the other tracker
down, a patch keeps every slot it does not name (including an invalid record
and fields a newer build wrote), and an invalid record is never stored. The
vault backend applies the same checks, and migration to the vault moves only
valid records, leaving an invalid one in the plaintext file.

A rejected read never stops startup. `initSyncAdapters` loads each tracker on
its own; a tracker whose credentials cannot be read starts disconnected, with a
`sync.credentials.unavailable` warning that names only the tracker, while local
playback and the other tracker carry on. Fix the file or vault entry, then
reconnect.

## Not implemented

Pull/import of remote lists, pagination, and ratings. No adapter reader or
writer exists for any of them on this branch, and no capability declares them.

## Settings and pause

Settings reads one typed projection — `ctx.sync` — carrying the adapters, the
resolved `SyncAuthAvailability`, and a `SyncStatus` snapshot. It never reads
`process.env`, never imports a credential literal, and never inspects adapter
internals; a unit test pins that. Controls are gated on declared capabilities,
so "Send episode progress" is absent for TMDB rather than present and inert.

Watchlist and favourite add/remove surfaces route through the same mirror seam
as media actions. It resolves a tracker-native identity before queuing, and
records a bounded diagnostic if a locally successful change cannot be mirrored.
`trackWatched` and `syncList` are checked before identity enrichment, rechecked
at outbox admission, and checked again in `deliver()` beside `enabled`, against
fresh config each time. A write the settings forbid creates no tracker-specific
intent. Its local reconciliation fact is settled under the current setting, so
opting in later does not unexpectedly replay mutations made while sync was
disabled. Cancellation while either admission read is awaiting config retains
the neutral fact and never creates or settles tracker intent. Reconciliation
composes the caller signal with the `SyncService` lifetime signal, so shutdown
also cancels an in-flight config read or identity enrichment promptly and
defers the neutral fact for a fresh service instance to replay.

## Durability boundary

Every watchlist, favourite, and history mutation upserts a tracker-neutral
`sync_reconciliation` fact in the same SQLite transaction as the local write.
The fact contains the local key and media identity, not a tracker, remote
operation, or token. The immediate/startup resolver rereads the durable local
state, proves tracker-native identity, applies the current opt-in gates, and
only then creates or coalesces an outbox row. A hard kill before projection
therefore leaves a replayable fact; a failed projection retains it and records a
bounded diagnostic. Disabled facts and definitive crosswalk misses are settled
without creating remote intent, preventing deferred consent; timeouts, lookup
errors, and caller cancellation retain the fact for a later attempt. History
from provider-native lanes such as AniDB reaches AniList only through an
explicit AniList id or a high-confidence `CatalogIdentityService` crosswalk —
bare numeric and provider ids are never reinterpreted.

Each reconciliation row carries a monotonic generation. A changed local fact
advances it, and workers compare-and-delete the exact id plus generation they
projected. If a list or history mutation supersedes an awaiting worker, stale
completion cannot erase the new fact; the worker rereads and immediately
projects the newer generation. Processing uses yielding batches under row and
time budgets, then schedules continuation while eligible facts remain, so a
large restart backlog does not stop at the first 100 or monopolise the event
loop. Retry attempt count and `next_attempt_at` are durable. Transient facts use
bounded exponential backoff and become temporarily ineligible, allowing later
facts to run; continuation waits until the earliest retry is due instead of
recursing at zero delay.

Progress coalescing is monotonic at the SQLite outbox conflict boundary: the
maximum proven episode wins in either arrival order, `completed` wins an equal
episode tie, and an older enqueue cannot replace a newer claimed generation.
The disposable-account CLI → SQLite → restart → remote smoke remains the
release gate because deterministic recovery tests do not prove a real remote
account mutation end to end.

**Linking is the opt-in.** A fresh connect (`connectNamedTracker`, shared by
Settings, `/sync` and setup) turns on `enabled`, `trackWatched` where the
tracker has episode progress, and `syncList` where it holds lists. Before this,
connecting left every flag at its default (off), so the account read
"connected · up to date" while nothing was ever sent. An account that was
already connected keeps the user's switches; setup turns sync on for one the
user ticked anyway, because the tick is the request. Every disconnect goes
through `disconnectNamedTracker`, which turns `enabled` off and keeps the other
switches for a later reconnect, so config never claims a link with no token
(#232).

**Pause** (`sync.pausedUntil`) is global and separate from `sync.<tracker>.enabled`.
Enabled off means never; paused means not right now. Work keeps queueing while
paused and goes out on resume, so pausing never costs an episode. The drain
checks the pause before claiming, so a paused queue holds no leases. An
unparseable timestamp fails open rather than stopping sync with nothing able to
explain why.

**Offline intent** (saved `offlineMode` or `--offline`) gates delivery the same
way: `SyncService` takes `isOfflineIntent` and the drain claims nothing while it
is true, so finishing a downloaded episode offline queues the progress without
contacting a tracker. Leaving offline mode in Settings calls `deliverSoon()`
(`apply-settings-to-runtime.ts`), and startup skips the sync pass while offline.

The root status crumb shows `sync✓`, `sync⏸`, `sync⚠`, or `sync✗`. Disconnected
earns no crumb — it is the default for most users and would be permanent noise.

## Rate limiting

AniList publishes `X-RateLimit-Limit` / `X-RateLimit-Remaining` on every
response and answers `429` with `Retry-After` and `X-RateLimit-Reset`;
`TrackerRateLimiter` reads all of it. Below ten remaining it spreads what is
left across the rest of the window; at zero it blocks until reset.

Short waits (up to three seconds) are absorbed in-flight. Anything longer is a
`rate-limited` outcome before any request: both adapters check
`shouldDefer()` first rather than sitting out the inline cap and sending early.
The outbox `defer()` writes the server's own instant to `next_attempt_at` and
**rolls back the attempt this claim started** — a row must not inherit a longer
backoff for a queue-wide condition it did not cause. The first `rate-limited`
outcome also sets a per-tracker deadline on the `SyncService` instance: every
row for that tracker is deferred without asking until it passes, across batches
of 25, the passes of one drain, and later drains. Other trackers keep draining.
The limit belongs to the connection, not to any one payload.

## GraphQL error fates

AniList reports application-level problems inside the envelope, often with a 200. They are classified by what can be done about them:

| Signal                                    | Fate                                                                         |
| ----------------------------------------- | ---------------------------------------------------------------------------- |
| `validation` map, or status 400/404       | dead-letter — a redelivery cannot change the answer                          |
| status 401/403, or an auth-shaped message | needs-reauth                                                                 |
| status 429                                | rate-limited, using AniList's wait                                           |
| anything else                             | retry — a wrong retry costs one request, a wrong dead-letter loses the write |

Both membership writes and the progress write read before they write, and the
read is classified too.
An unreadable lookup refuses rather than guessing: removing from a watchlist
used to report _success_ when the lookup was rejected, and `ToggleFavourite` is
a flip rather than a set, so firing it blind turns a redelivery into a flip-flop.
