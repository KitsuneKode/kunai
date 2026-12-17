# Kunai — Roadmap

Last updated: 2026-11-28

This is the **only index of active work** in `.plans/`. Everything indexed here
is unfinished. Landed, superseded, and one-shot plans live in
[`.archive/`](../.archive/README.md) and carry **no authority**.

**Code wins.** If a plan disagrees with the repo, the repo is right — fix the
plan in the same change set. Shipped behavior belongs in `.docs/` and
`docs/users/`, not here.

## Execution mode

CLI first. Web, desktop, remote sync, paid cloud compute, premium dashboards,
watch rooms, and account-required flows are parked until the CLI runtime feels
excellent. Their direction is recorded in
[kunai-architecture-and-cache-hardening.md](../.archive/plans/kunai-architecture-and-cache-hardening.md)
and [kunai-experience-and-growth-moat.md](../.archive/plans/kunai-experience-and-growth-moat.md)
so it is not re-derived — not because it is scheduled.

## Locked decisions

| Doc                                                                                            | Owns                                                   |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| [kunai-beta-v1-scope-and-contracts.md](../.archive/plans/kunai-beta-v1-scope-and-contracts.md) | Beta v1 scope, architecture seams, telemetry posture   |
| [kunai-execution-passes-and-cli-modes.md](./kunai-execution-passes-and-cli-modes.md)           | Execution passes, CLI modes, autoskip                  |
| [kunai-principal-grill-qa.md](../.archive/plans/kunai-principal-grill-qa.md)                   | Product/architecture decisions already pressure-tested |

## Active tracks

Product direction: [Stremio-like client and surface for everyone (with unmerged branch/worktree triage)](./2026-11-28-stremio-like-client.md).

Current execution: [v0.4.0 launch sequence and a reason to come back](./2026-11-27-launch-and-retention.md).

After the 2026-11-28 merge train: [post-v0.4.0 program, merge order and release verification checklist](./2026-11-28-post-v040-program.md).

Quality push: [road to 9.5 — every reviewed dimension, competitors, workstreams W1–W6](./2026-11-24-road-to-9-5.md).

Players and mobile order: [VLC and IINA beside mpv, and the mobile sequence](./2026-11-24-players-vlc-iina-and-mobile-order.md).

Watching UX follow-up: [first-run, playback, Tracks and shell coherence](../.archive/plans/2026-10-23-watching-ux-coherence.md).
Watching capability recovery: [provider inventories, playback truth and discoverable controls](../.archive/plans/2026-10-24-watching-capability-recovery.md).
Integration and test safety: [analytics isolation, review reconciliation and checkout recovery](../.archive/plans/2026-10-25-integration-and-test-safety.md).

### v0.4.0 release gates

The watching candidate ships as **v0.4.0**. Its implementation is on main
(the [archived candidate plan](../.archive/plans/2026-10-22-watching-release-candidate.md)
and the 2026-11-26 merge train, #841–#845 last). No code is open for the tag.
What remains is qualification, all maintainer-run:

1. **A fresh `release-signoff` run** (Actions → Provider matrix). The last
   passing run predates #841, which changed the default provider order, and
   the Release workflow requires a signoff artifact for the current defaults.
2. **The uncached release gate** — `--force`, so no turbo replay counts.
3. **A real desktop journey on the built candidate:** install → search → play
   → resume, then the candidate Windows binary before approving publish.
4. **Release workflow with `0.4.0` and the signoff id.** Merge the release
   metadata PR before announcing `brew` or `scoop`; until it merges
   `Formula/kunai.rb` and `bucket/kunai.json` still install v0.3.0.
5. **npm publishing readiness:** confirm owner bootstrap and trusted
   publishing for the full package set (the October record found both Android
   package names unregistered).
6. **Physical-phone pass** (#631), or ship desktop and keep Termux labelled a
   preview — the launch plan forbids showing Termux before a device pass.

Not gates, but decide before announcing: AllManga's crypto canary has failed
since 2026-11-23 (#724, build id rotated); it is the last anime fallback, so
either recover it or name the demotion in the notes. The catalog still falls
back to a borrowed TMDB key (`apps/cli/src/services/catalog/tmdb-proxy.ts`);
`release.yml` already reads a `KUNAI_TMDB_BUILD_KEY` secret, but the repo
does not set one yet. The `AUR_SSH_PRIVATE_KEY` secret is set (2026-11-26);
its public half on the AUR account only gates announcing AUR. Earlier evidence:
[candidate evidence](../.release/watching-candidate-2026-10-22.md) — its
"Remaining release gates" section is from October and superseded by this list.

Every row has real remaining work. When a plan's core lands, move it to the
archive and put only the residue here.

### Shell and UI

| Track                       | Remaining                                                 | Plan                                                                                                   |
| --------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Single mounted content tree | Collapse `SearchPhase`/`PlaybackPhase` launcher loops     | [phase-1.8-single-mounted-content-tree.md](../.archive/plans/phase-1.8-single-mounted-content-tree.md) |
| Persistent shell            | Full back-stack, root-owned footer                        | [persistent-shell-implementation.md](./persistent-shell-implementation.md)                             |
| Fullscreen root shell       | Flatten remaining nested chrome                           | [fullscreen-root-shell-redesign.md](../.archive/plans/fullscreen-root-shell-redesign.md)               |
| Sakura theme rollout        | Remaining surfaces after the token foundation             | [sakura-rollout.md](./sakura-rollout.md)                                                               |
| Terminal image protocol     | Flicker hardening and `ink-shell` split                   | [ui-polish-and-image-protocol.md](../.archive/plans/ui-polish-and-image-protocol.md)                   |
| Kanna residue               | Novelty decay, docs-site poses and per-part motion        | [2026-11-27-kanna-residue.md](./2026-11-27-kanna-residue.md)                                           |
| Competitive parity (shell)  | `/theme` command, saved idle row, mouse input, IPTV scope | [competitive-parity-and-growth.md](./competitive-parity-and-growth.md)                                 |

### Playback and providers

| Track                        | Remaining                                                                                                                                                                                                                  | Plan                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stremio-like client          | Phase 0–4: gateway-confined addon HLS/DASH (M2), vaulted addon URLs, hot-reload install, aggregated source picker, `/catalog`/`/meta`/`/subtitles`, Trakt sync, `kunai serve` web companion, Cast A/V, and branch triage   | [2026-11-28-stremio-like-client.md](./2026-11-28-stremio-like-client.md)                                                                                                                                                                                                                                                                                                            |
| Mobile terminal runtime      | Node/a-Shell host proofs and the Termux binary + player handoff (#287) implemented; physical qualification, catalog/providers, installers, and publishing remain                                                           | [runtime](../.docs/mobile-terminal-runtime.md) · [device lab](../.docs/mobile-device-lab.md) · [mobile app design](../.archive/plans/mobile-app-runtime.md) · [terminal handoff](./mobile-terminal-handoff.md) · [handoff implementation](../.archive/plans/mobile-terminal-handoff-implementation.md) · [mobile parity and phone web](./2026-10-11-mobile-parity-and-phone-web.md) |
| Queue and phone follow-up    | Truthful queue state; qualify real phone request profiles, offline durability, and no-store touch direction                                                                                                                | [decisions and evidence](../.archive/plans/2026-10-03-queue-mobile-followup.md)                                                                                                                                                                                                                                                                                                     |
| Provider playback resilience | Miruro gate budget. The AllManga crypto canary is scheduled (#721) and red since 2026-11-23 (#724)                                                                                                                         | [provider-playback-resilience.md](./provider-playback-resilience.md)                                                                                                                                                                                                                                                                                                                |
| Provider resolve hardening   | Health recovery, latency ordering, and measured hedge-delay calibration                                                                                                                                                    | [provider-resolve-hardening-handoff.md](../.archive/plans/provider-resolve-hardening-handoff.md)                                                                                                                                                                                                                                                                                    |
| Provider hardening           | Research and scraper capability roadmap                                                                                                                                                                                    | [provider-hardening.md](./provider-hardening.md)                                                                                                                                                                                                                                                                                                                                    |
| Provider result contract     | Contract work before broad `@kunai/core` extraction                                                                                                                                                                        | [provider-result-contract.md](./provider-result-contract.md)                                                                                                                                                                                                                                                                                                                        |
| Beta UI/provider hardening   | Tasks 8–10: input routing, subtitle calls, display honesty                                                                                                                                                                 | [beta-ui-provider-runtime-hardening.md](../.archive/plans/beta-ui-provider-runtime-hardening.md)                                                                                                                                                                                                                                                                                    |
| Resolve UX and Playwright    | Pick up during a browser/provider reliability pass                                                                                                                                                                         | [resolve-ux-and-playwright-lifecycle.md](../.archive/plans/resolve-ux-and-playwright-lifecycle.md)                                                                                                                                                                                                                                                                                  |
| Provider platform            | Phase 0: own TMDB key, durable catalog cache, fallback catalog sources, health-triggered hotfix refresh. Then catalog contract, signed provider packs, unified update agent, repositories and addons (four decisions open) | [2026-11-23-provider-platform.md](./2026-11-23-provider-platform.md)                                                                                                                                                                                                                                                                                                                |
| Manga reader lane            | `manga` lane scoped: `src/image` carries the render layer; slice 1 = MangaDex + reader surface                                                                                                                             | [manga-reader-lane.md](./manga-reader-lane.md)                                                                                                                                                                                                                                                                                                                                      |
| Anitaku provider lane        | Spec only: search markup, AES embed chain, domain rotation via hotfix manifest                                                                                                                                             | [spec](./2026-11-25-anitaku-provider.md)                                                                                                                                                                                                                                                                                                                                            |
| Provider expansion           | FMHY survey ranked six independent backends per lane; batch 1 (VidBolt, AniLight, Anidap) is in progress, then Atlantic/VidOra, VidFast, AnimeParadise                                                                     | [survey](../.docs/provider-dossiers/2026-11-27-fmhy-candidate-survey.md)                                                                                                                                                                                                                                                                                                            |
| YouTube done right           | Probe every resolved stream, follow yt-dlp client defaults, verified quality/audio/caption choice, chapters + SponsorBlock, collections and live, optional DeArrow                                                         | [2026-11-27-youtube-done-right.md](./2026-11-27-youtube-done-right.md)                                                                                                                                                                                                                                                                                                              |
| Provider DNS (DoH)           | Landed; live `test:live:rivestream` from a network that sinkholes provider names                                                                                                                                           | [archived plan](../.archive/plans/2026-11-25-doh-provider-fetch.md)                                                                                                                                                                                                                                                                                                                 |

### Offline and release stability

| Track                          | Remaining                                                                                            | Plan                                                                                                                 |
| ------------------------------ | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Provider-independent offline   | Candidate fix: downloads survive provider retirement; merge and platform qualification pending       | [offline-provider-independent-playback.md](../.archive/plans/offline-provider-independent-playback.md)               |
| Offline artwork cache          | Library previews                                                                                     | [offline-artwork-cache-and-library-previews.md](../.archive/plans/offline-artwork-cache-and-library-previews.md)     |
| Boundary + downloads           | Reviewed adaptive-download design, not started                                                       | [boundary-hardening-and-adaptive-downloads.md](../.archive/plans/boundary-hardening-and-adaptive-downloads.md)       |
| Poster release smokes          | Real-terminal Kitty, iTerm2, Sixel, and multiplexer pass                                             | [poster-protocol-release-smokes.md](./poster-protocol-release-smokes.md)                                             |
| Setup wizard release hardening | Independent media language profiles, cancellable OAuth, then real-terminal restore-point walkthrough | [2026-08-27-release-setup-and-oauth-hardening.md](../.archive/plans/2026-08-27-release-setup-and-oauth-hardening.md) |

### Analytics

| Track                    | Remaining                                                                                                                                                                                                                          | Plan                                                                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Usage analytics redesign | Explicit opt-in and the live aggregate endpoint are deployed; stable-secret, firewall, retention, cron, cost, and live opt-in/disable signoff remain                                                                               | [usage-analytics-redesign.md](../.archive/plans/usage-analytics-redesign.md) · [design](../.archive/plans/usage-analytics-redesign-design.md) |
| Analytics day boundary   | Task 8 only: schedule is now `0 19 * * *`; prove the IST clock is live in prod before merge, then verify the first run                                                                                                             | [2026-09-11-analytics-ist-day-boundary.md](../.archive/plans/2026-09-11-analytics-ist-day-boundary.md)                                        |
| Credible usage analytics | Zero-collection download/install/update counts (GitHub assets, npm, Android), less invasive opt-in ping (monthly-rotating id, cohort month, no durable per-install record, Android `os`), neutral consent, `analytics log`, badges | [2026-11-24-analytics-credible-usage.md](../.archive/plans/2026-11-24-analytics-credible-usage.md)                                            |

### Docs

| Track                           | Remaining                                                                                                                            | Plan                                                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Analytics series + social cards | Serve the retained `daily_rollup` history, adoption/trend charts, per-share OG images                                                | [2026-08-26-analytics-series-and-social-cards.md](../.archive/plans/2026-08-26-analytics-series-and-social-cards.md) |
| User docs overhaul              | Accuracy/framing PR first; then first-run, debugging playbook, coverage, nav, agent-docs, deploy `apps/docs` to kunai.kitsunekode.in | [2026-08-18-user-docs-overhaul.md](./2026-08-18-user-docs-overhaul.md)                                               |

### Growth and distribution

| Track                      | Remaining                                                                                                             | Plan                                                                   |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Install channels           | Tap, Scoop bucket and AUR `kunai-bin` are built by `package-channels.yml`; first publish rides the v0.4.0 metadata PR | [competitive-parity-and-growth.md](./competitive-parity-and-growth.md) |
| Localization and community | Localized READMEs, community surface, topics + comparison-table positioning                                           | [competitive-parity-and-growth.md](./competitive-parity-and-growth.md) |

### Security review

| Track                           | Remaining                                                                                                                                                                                                | Plan                                                                                          |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Security and improvement review | M1, M4, M5, L2, the M3 SQL half and the signing pin are fixed (#781, #779, #778, #797, #835). Open: Stremio probe/player connection split (M2), the M3 edge rate limit, first media URL on mpv argv (L1) | [2026-11-25 security and improvement review](./2026-11-25-security-and-improvement-review.md) |

### Verification and CI

| Track                | Remaining                                                                                         | Plan                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Test and CI maturity | Native crash diagnosis, merge enforcement, measured CI cost, coverage and agent verification gaps | [2026-09-12-test-ci-audit.md](../.archive/plans/2026-09-12-test-ci-audit.md) |

### Structure

| Track                        | Remaining                                                                                                                                                                     | Plan                                                                                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Turborepo package boundaries | Phase 4G provider package migration                                                                                                                                           | [turborepo-and-package-boundaries.md](../.archive/plans/turborepo-and-package-boundaries.md)           |
| Codebase architecture sweep  | Planning                                                                                                                                                                      | [codebase-architecture-sweep.md](../.archive/plans/codebase-architecture-sweep.md)                     |
| CLI structure and naming     | Planned                                                                                                                                                                       | [cli-structure-and-naming.md](../.archive/plans/cli-structure-and-naming.md)                           |
| Search/catalog service       | Active design; implementation stays pragmatic                                                                                                                                 | [search-service.md](./search-service.md)                                                               |
| Agent verification loop      | L2 replay + L3 tmux + real-mpv tier + fresh-profile onboarding landed with `verify-kunai` skill; real-mpv CI leg runs push-only. Remaining: advertised-key coverage-map spike | [2026-08-31-agent-verification-harness.md](../.archive/plans/2026-08-31-agent-verification-harness.md) |

### Production readiness — external audit

Numbered plans from an external audit. They keep their original numbers because
the K-reconciliation below and the commit history both cite them by id.

| Plan                                                                 | Remaining work                                                            | Status                                            |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------- |
| [006](../.archive/plans/006-startup-defer-network-and-providers.md)  | Startup provider loading residue                                          | BLOCKED (engine registry is intentionally fixed)  |
| [008](../.archive/plans/008-tui-timer-and-poster-perf.md)            | Download-alert root coupling                                              | BLOCKED (other timer/poster slices landed)        |
| [010](../.archive/plans/010-characterization-tests-for-giants.md)    | Characterization net for private `AppRoot`                                | PARTIAL (shell-side net landed; harness exists)   |
| [011](../.archive/plans/011-split-shell-workflows.md)                | Split `shell-workflows.ts`                                                | BLOCKED by 010                                    |
| [012](../.archive/plans/012-decompose-playback-phase.md)             | Pure planners for the recovery and control-action branches                | PARTIAL (phase split into stage modules landed)   |
| [013](../.archive/plans/013-split-ink-shell-host-surface.md)         | Split Ink host/surface/overlay winner                                     | BLOCKED by 010                                    |
| [014](../.archive/plans/014-enforce-layering-boundaries.md)          | Retire remaining baselined layer inversions                               | BLOCKED (boundary ratchet is active)              |
| [015](../.archive/plans/015-retire-legacy-flat-modules.md)           | Retire legacy flat root modules                                           | BLOCKED by 011 and 012                            |
| [021](../.archive/plans/021-provider-contract-enforcement.md)        | Enforce or remove unread provider/relay contracts                         | PARTIAL; K-04/K-08 release slice complete         |
| [022](./022-shell-interaction-coherence.md)                          | Destructive confirms, filter capture, errors, Esc semantics               | PARTIAL; 022.1 landed                             |
| [023](../.archive/plans/023-cli-surface-honesty.md)                  | CLI surface honesty                                                       | PARTIAL; K-16 fixed by PR #144                    |
| [030](../.archive/plans/030-distribution-documentation-truth.md)     | Distribution documentation truth                                          | TODO after release behavior settles               |
| [032](../.archive/plans/032-sync-identity-and-capability-truth.md)   | Disposable-account production container → outbox → restart → remote smoke | PARTIAL; deterministic implementation is complete |
| [043](../.archive/plans/043-history-key-migration-transaction.md)    | Transactional legacy history-key migration                                | LANDED via #293                                   |
| [044](../.archive/plans/044-namespace-mal-history-keys.md)           | Namespace MAL-derived history keys                                        | READY (needs migration review)                    |
| [045](../.archive/plans/045-repoint-title-id-references-on-merge.md) | Repoint `title_id` references when consolidation merges                   | READY (classify tables first)                     |

### Second audit — 2026-09-19

Written against `main@51f19b633` for open issues with no PR in flight. Execute
in number order unless a row says otherwise.

| Plan                                                                  | Issue | Remaining work                                                                                                            | Status                             |
| --------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| [048](../.archive/plans/048-deterministic-download-disk-admission.md) | #238  | none — statfs dep injection + deterministic stub landed                                                                   | LANDED                             |
| [049](../.archive/plans/049-vidlink-endpoint-quarantine.md)           | #194  | none — `ProviderHttpError` classification + quarantine on both legs landed                                                | LANDED                             |
| [050](../.archive/plans/050-hls-rendition-tracks.md)                  | #189  | switch Miruro's `expandHlsMasterPlaylist` call to `expandHlsMasterInventory` (VidLink consumes renditions; Miruro static) | PARTIAL                            |
| [051](../.archive/plans/051-audit-adrs.md)                            | #117  | enforcement follow-ups: containment wrapper impl + gate holes #105/#109 (deferred by plan)                                | LANDED                             |
| [052](../.archive/plans/052-os-credential-vault.md)                   | #179  | native Keychain binding to remove `security -w` argv exposure; vault spawns off the first-paint path (measure under 060)  | PARTIAL                            |
| [053](../.archive/plans/053-evp-bytes-to-key.md)                      | #106  | none — EVP_BytesToKey port landed, `crypto-js` dropped                                                                    | LANDED                             |
| [054](../.archive/plans/054-anime-season-entry-resolution.md)         | #266  | live AniList relations fetch + AniDB consumption of resolveSeasonEntryId                                                  | PARTIAL (contract landed)          |
| [055](../.archive/plans/055-provider-cache-generalization.md)         | #205  | none — anidb/vidlink persist via the port; rivestream stays memory-only, youtube/hianime already covered                  | LANDED                             |
| [056](../.archive/plans/056-namespaced-direct-play-ids.md)            | #92   | imdb→tmdb resolution via TMDB `/find` — `imdb:` ids rejected until then                                                   | PARTIAL                            |
| [057](../.archive/plans/057-command-reachability-residue.md)          | #91   | `/queue-season` on browse series rows (root palette listing landed; browse row pending)                                   | PARTIAL                            |
| [058](../.archive/plans/058-fractional-episode-count-source.md)       | #273  | name the `448.2` producer — provenance logging landed, needs a live repro                                                 | PARTIAL                            |
| [059](../.archive/plans/059-npm-update-notify-e2e.md)                 | #121  | Real-machine pass on the npm-channel update notify path                                                                   | TODO (needs npm-installed machine) |
| [060](../.archive/plans/060-first-paint-profile.md)                   | #275  | Cold/warm first-paint attribution before any reorder; must also cover the 052 vault probe/migrate spawns on the boot path | TODO                               |
| [061](../.archive/plans/061-install-ps1-parity-gaps.md)               | —     | `KUNAI_REPO` + deps-for-all-methods; then a parity-contract test so seams can't drift                                     | TODO                               |
| [062](../.archive/plans/062-post-install-cleanup-rejection.md)        | —     | Fix `cleanupOldVersions` rejection; classify all `void` sites; write the convention                                       | TODO                               |
| [063](../.archive/plans/063-docs-dev-dep-advisories.md)               | —     | Candidate audit is clean and PR/release gates exist; decide release-age policy and add scheduled reporting                | PARTIAL                            |
| [064](../.archive/plans/064-analytics-day-table-order-and-paging.md)  | —     | none — day-by-day table is newest-first with chunked reveal                                                               | LANDED                             |
| [065](../.archive/plans/065-share-landing-cta-resilience.md)          | —     | `/w/` CTA: post-click "install below" state + copyable `kunai://` link                                                    | TODO                               |
| [066](../.archive/plans/066-analytics-cross-links-and-staleness.md)   | —     | none — release links, `#day-by-day` anchor, and the 48h stale badge all landed                                            | LANDED                             |
| [067](../.archive/plans/067-chart-table-highlight-sync.md)            | —     | none — chart hover reveals and scrolls the matching table row                                                             | LANDED                             |

048–058 have landed on main; a PARTIAL row carries only the residue it names.
Review residue that did not fit a row above:

- **054 follow-ups** — live AniList `relations` fetch into `TitleIdentity` and
  the AniDB adapter consuming `resolveSeasonEntryId`. The landed branch is the
  contract + pure resolver only; ordinal guessing is still what runs today.
- **052 follow-ups** — native Keychain binding to remove the `security -w`
  argv exposure; vault spawns off the first-paint path (measure under 060).
- **056 residue** — `imdb:` is accepted by the grammar but nothing resolves
  imdb→tmdb (`TitleDetailService` only _reads_ `imdb_id` from TMDB). Reject or
  add `/find` before advertising it in `--help`.

Audit reconciliation (verified against `main@51f19b633` — close, don't plan):

- **#192 cancelled resolves → negative health** — already fixed;
  `isProviderHealthNeutral` guards `createExhaustedResult`
  (`resolve-helpers.ts:79-94`), landed in PR #185 on 2026-08-25. Stale issue.
- **#278 changeset-on-staged-version guard** — already fixed;
  `release-guard.ts:135-140` fails when pending changesets meet a `staged`
  release artifact. Stale issue.
- **#91 command reachability** — mostly landed (#268 coverage test + #282);
  residue only → plan 057.
- **#92 minimal mode** — shipped as `-m/--minimal`; residue is the
  namespaced-id flag → plan 056.
- **#274 hedge calibration** — owned by provider-resolve-hardening-handoff
  Slice C; not re-planned.
- **#205 provider cache** — port + Miruro landed in #206, warm-on-search in
  `SearchPhase`; residue is generalization → plan 055.
- **#109–#113** — owned by the numbered architecture plans (010–015) and the
  codebase-architecture-sweep; not re-planned.

Status values: TODO · PARTIAL · BLOCKED (with reason) · IN PROGRESS.

## K-01–K-17 reconciliation

The local `docs/agents/kunai-audit-handoff.html` is an audit snapshot taken
before most of this landed, **not** a current authority. Most of its "open"
findings are fixed below, and its suggested first week would redo landed work.
It is deliberately ignored by Git and agent indexes. This table replaces its
status claims.

Count: **17 fixed, 0 open**.

| Finding | Current status | Evidence / owner                                                                                                                                                       |
| ------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K-01    | FIXED          | Exact Bun connect strings remain covered by network/TMDB regression tests.                                                                                             |
| K-02    | FIXED          | PR #48 exports every diagnostic category in support bundles.                                                                                                           |
| K-03    | FIXED          | PR #42 preserves sticky offline truth and search failure copy.                                                                                                         |
| K-04    | FIXED          | Removed the unread video fallback flag, media-host allowlist, and URL rewrite helper. Relay configuration is metadata-only; no shared video relay was added.           |
| K-05    | FIXED          | PR #46 preserves the working Windows launcher across activation failure.                                                                                               |
| K-06    | FIXED          | Session phase moves from ready to playing only inside the confirmed `playback-started` callback.                                                                       |
| K-07    | FIXED          | PR #27 restores playing after progress resumes and rejects stale mpv work.                                                                                             |
| K-08    | FIXED          | Removed the retired video-relay symbol and its baseline. Geo-block detection remains separately named as plan 021 Stage 2 debt rather than hidden in a generic pair.   |
| K-09    | FIXED          | PR #45 preserves the last-known-good atomic JSON target on Windows.                                                                                                    |
| K-10    | FIXED          | This reconciliation removes stale top-level TODO/checklist authorities, archives landed plans, and corrects provider/poster docs.                                      |
| K-11    | FIXED          | Auto-advance reads one exact queue head before catalog planning, so play-next interrupts before countdown while ordinary rows wait.                                    |
| K-12    | FIXED          | PR #47 adds download claim CAS, state-safe publication, and crash recovery.                                                                                            |
| K-13    | FIXED          | One-shot IPC bootstrap failure terminates and reaps its owned child; generation tests prevent clearing a replacement control.                                          |
| K-14    | FIXED          | PR #37 gives slow installer suites an explicit reachable timeout budget.                                                                                               |
| K-15    | FIXED          | PR #44 structurally contains recursive staging cleanup.                                                                                                                |
| K-16    | FIXED          | PR #144 added a pure launch-plan reader that exits before locks, storage, container bootstrap, probes, or dependency checks; protocol and rollback plans remain valid. |
| K-17    | FIXED          | PR #53: AllAnime and Miruro prefer a proven season-relative episode; absolute-only inputs retain absolute routing.                                                     |

## Release-focused train

1. The docs/truth reconciliation and plan 047 lifecycle slice are complete.
2. Provider routing plan 046 and the plan 021 K-04/K-08 release slice are
   complete. PR #144 completed K-16 without narrowing valid launch previews.
3. Plan 043 is complete — the transaction had already landed; the rollback and
   accumulated-field tests that prove it, and a poster-URL loss those tests
   exposed on the legacy-key migration path, shipped separately.
4. The rebased tracker-sync implementation and plan 032's deterministic work
   are complete. Keep sync experimental until the disposable-account live smoke
   proves the production container → SQLite outbox → restart → remote mutation path.
5. Run the deterministic release gate, provider signoff, real mpv playback,
   and poster-protocol smokes. Only then merge version PR #327.

The release PR is intentionally last: Changesets will keep updating it while
stability fixes merge, and merging it early would version an incomplete
candidate.

### Delivery and follow-ups — 2026-10-02

Proposed, not started. Written against `origin/main@e509732e7` and the open-PR
state on 2026-10-02.

| Plan                                                                                                       | Remaining work                                                                                                                 | Status   |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------- |
| [2026-10-02-pr-stack-consolidation.md](../.archive/plans/2026-10-02-pr-stack-consolidation.md)             | 30 PRs landed 2026-10-07; re-implement the unmerged stacks' security, playback and UX residue                                  | PARTIAL  |
| [2026-10-02-signed-provider-profile-feed.md](../.archive/plans/2026-10-02-signed-provider-profile-feed.md) | Core shipped in #721 as the signed hotfix manifest; residue (packs, catalog, update agent) moved to the provider platform plan | LANDED   |
| [2026-10-02-share-moment-discoverability.md](./2026-10-02-share-moment-discoverability.md)                 | Surface the existing `Ctrl+Shift+S` share-at-timestamp key in the playing legend, README and docs                              | PROPOSED |
| [2026-10-02-color-followups.md](../.archive/plans/2026-10-02-color-followups.md)                           | After the APCA text-tier retune: remove the remaining `dimColor` double-dimming once the PR stacks land                        | PROPOSED |

### Release readiness — 2026-10-08

The October 8 audit used `integrate/backlog-20261007@f840fe511`. Gate 0 and
its residue landed through #591 and #613. The October 22 watching candidate
reconciles the remaining fixes against current main; Phase 1 and actual
candidate qualification remain release-blocking.

| Plan                                                                                 | Remaining work                                                                     | Status      |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ----------- |
| [2026-10-08-release-readiness.md](../.archive/plans/2026-10-08-release-readiness.md) | Reconcile remaining blockers and qualify the combined candidate; Gate 0 has landed | IN PROGRESS |

## Rules

1. `.plans/` holds unfinished work only, and is the **only** plan directory.
   There is no second board.
2. This file is the only index for `.plans/`. A plan that is not indexed here
   does not exist.
3. Every active plan carries a truthful status line.
4. A landed core moves to `.archive/plans/` (or `.archive/numbered-plans/` for a
   numbered audit plan); leftover polish becomes one row above.
5. Detail belongs in a plan, not this index.
6. Never cite `.archive/` as current behavior.
7. Numbered plans keep their ids. Do not renumber — the K-reconciliation and the
   commit history cite them.
