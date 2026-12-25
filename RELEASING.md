# Releasing Kunai

This repo uses Changesets + Turborepo for versioning, changelogs, and release notes.

**Published package:** `@kitsunekode/kunai` (`apps/cli/`). Internal `@kunai/*` workspace packages are not published.

## One-time setup

- Keep `main` as the release branch.
- An npm owner must ensure that the complete public package set exists once:

  ```text
  @kitsunekode/kunai
  @kitsunekode/kunai-android-arm64
  @kitsunekode/kunai-android-x64
  @kitsunekode/kunai-darwin-arm64
  @kitsunekode/kunai-darwin-x64
  @kitsunekode/kunai-linux-arm64
  @kitsunekode/kunai-linux-arm64-musl
  @kitsunekode/kunai-linux-x64
  @kitsunekode/kunai-linux-x64-musl
  @kitsunekode/kunai-windows-arm64
  @kitsunekode/kunai-windows-x64
  ```

  npm cannot attach a trusted publisher to a package name that has never been
  created. If any name is absent, an owner must bootstrap it once before the
  protected workflow is allowed to publish a real release.

- Configure npm Trusted Publishing (OIDC) separately for **all eleven packages**:
  - npm package settings → Trusted publishers
  - GitHub repository: `KitsuneKode/kunai`
  - Workflow path: `.github/workflows/release.yml` (workflow filename `release.yml`)
  - GitHub environment: `release-production`
  - **Allow npm publish** must be ticked on every one of the eleven packages.
    npm's current trusted-publisher form always permits `npm stage publish`;
    direct publish is the separate opt-in. If only staging is allowed, the
    protected job can stage immutable bytes that `npm view` never makes visible.
- Configure the GitHub Actions environment `release-production` with required reviewers (publication waits on approval).
- Do not configure or pass `NPM_TOKEN` / `NODE_AUTH_TOKEN` in the publish job.
  Trusted publishing authenticates the npm CLI through GitHub OIDC and requires
  `permissions: id-token: write`.

Before the first protected run, and whenever ownership or trusted-publisher
settings change, preflight every package at the candidate version:

```sh
VERSION=0.3.0
for PACKAGE in \
  @kitsunekode/kunai \
  @kitsunekode/kunai-android-arm64 \
  @kitsunekode/kunai-android-x64 \
  @kitsunekode/kunai-darwin-arm64 \
  @kitsunekode/kunai-darwin-x64 \
  @kitsunekode/kunai-linux-arm64 \
  @kitsunekode/kunai-linux-arm64-musl \
  @kitsunekode/kunai-linux-x64 \
  @kitsunekode/kunai-linux-x64-musl \
  @kitsunekode/kunai-windows-arm64 \
  @kitsunekode/kunai-windows-x64
do
  npm view "${PACKAGE}@${VERSION}" name version dist.integrity --json
done
```

An absent candidate version is expected for a new release. An absent package
name is different: stop before a real release unless an npm owner has created
that package and configured its trusted publisher. Authentication, permission,
network, malformed-response, and integrity errors are failures, not absence.

## Per-change workflow (normal releases)

1. Implement the change on a branch.
2. Run `bun run changeset` and select `@kitsunekode/kunai` when prompted.
3. Commit the generated `.changeset/*.md` file with your feature/fix commits.
4. Open a PR. The **Release Guard** workflow runs `bun run guard` and fails on version/changelog drift.
5. Merge to `main`. The **Release** workflow opens or updates a version PR only — it never publishes on push.
6. Review and merge the version PR (`chore: version packages`). That commit bumps `apps/cli/package.json`, synchronizes native platform pins and `bun.lock`, updates both changelogs, and regenerates staged `.release/kunai-vX.Y.Z.{md,json}` artifacts. Check the frozen install, generated docs data and version-bearing setup captures before merging.
7. Manually dispatch **Release** with the exact version string (must match `apps/cli/package.json`) and the provider signoff run id, wait for **confirmation**, approve `release-production`, and let candidate → confirmation → publish → metadata complete. Review the resulting metadata PR, approve its workflow runs if requested, and merge after required checks pass.

**Never hand-edit** `apps/cli/package.json` `version` or `apps/cli/src/main.ts` for releases. Runtime version (`KUNAI_VERSION`) is derived from `package.json` at build time.

## Changeset body convention

Write user-facing release notes in the changeset body. Prefer this shape so `scripts/sync-root-changelog.ts` can mirror a clean narrative to the root changelog:

```markdown
Short one-line summary of the release.

### Highlights

- ...

### Features

- ...

### Fixes

- ...

### Performance

- ...
```

`### Highlights`, `### Features`, `### Fixes`, and `### Performance` are optional but recommended. If a release has no platform-specific impact, say so explicitly.

## Changelog ownership

| File                       | Role                                                                                                                                                            |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/cli/CHANGELOG.md`    | **Canonical.** Updated by `changeset version`; ships with the npm package.                                                                                      |
| `CHANGELOG.md` (repo root) | **Mirrored narrative view.** Auto-updated by `bun run scripts/sync-root-changelog.ts` during `bun run version:packages`. Do not hand-edit for routine releases. |

## Release metadata (schema v2)

Each `.release/kunai-vX.Y.Z.json` carries publication state:

| `status`    | Meaning                                                                                   |
| ----------- | ----------------------------------------------------------------------------------------- |
| `staged`    | Versioned and reviewed locally; **not** public history. Docs show it under Upcoming only. |
| `published` | npm + GitHub tag/assets verified; eligible as public latest.                              |
| `withdrawn` | Retired from public latest/history surfaces; keeps any existing `publishedAt`.            |

Rules:

- New artifacts from `bun run release:notes` / `version:packages` default to `status: "staged"` and `publishedAt: null`.
- Only `bun run scripts/set-release-status.ts` should flip status (never hand-edit for routine releases).
- `published` → `staged` is forbidden; use `withdrawn` to retire.
- Docs public latest is the newest **published** artifact. Example: **0.2.5** is published latest; **0.2.6** may exist as staged and must not appear as history or latest until promoted.

```sh
bun run scripts/set-release-status.ts <version> staged
bun run scripts/set-release-status.ts <version> published <ISO-8601>
bun run scripts/set-release-status.ts <version> withdrawn
```

## Staged promotion workflow

Event split in `.github/workflows/release.yml`:

### 1. Push to `main` → version PR only

Job **`version-pr`**: `changesets/action` runs `bun run version:packages` and opens/updates `chore: version packages`. No npm publish, no tags, no GitHub Releases.

After the version PR merges, expect:

- Bumped `@kitsunekode/kunai` version in `apps/cli/package.json`
- Matching native platform pins and `bun.lock`, refreshed with `bun install --lockfile-only --ignore-scripts`; CI continues to install with `--frozen-lockfile`
- Updated `apps/cli/CHANGELOG.md` + root `CHANGELOG.md`
- Staged `.release/kunai-vX.Y.Z.md` + `.release/kunai-vX.Y.Z.json` (`status: staged`)

### 2. Manual dispatch → build preserved candidate

Actions → **Release** → **Run workflow** → set `version` to the exact semver (e.g. `0.3.0`) and `provider_signoff_run_id` to the Actions run that uploaded `release-provider-signoff-<id>`.

Job **`candidate`** (no publish):

1. Asserts `inputs.version` equals `apps/cli/package.json` `version`
2. `bun run ci` → `build` → `pkg:check` → real npm global install → `guard` → `release:notes:check`
3. Takes the five binaries that job **`native-binaries`** built on macOS,
   Windows and Linux ARM runners, builds the other five here, adds the
   deterministic archives, verifies the exact 30 native files listed below, and
   runs compiled binary smoke
4. Builds the ten exact-version npm platform packages and preserves their
   tarballs, then runs `bun run release:pack` to preserve the launcher as
   `.release-candidate/kunai-npm.tgz`
5. Stages the native files under an isolated `native/` directory, reverifies
   that exact 30-file directory, creates GitHub OIDC attestations for all 30
   subjects, then uploads artifact
   `kunai-release-candidate-<version>-<commit-sha>` with the preserved launcher
   and platform-package tarballs alongside it (14-day retention). Downstream
   jobs download this immutable artifact by its numeric artifact id.

The native and npm platform sets both include the two Android targets. The
launcher plus ten platform packages make eleven npm packages in total.

The exact native directory is:

```text
kunai-linux-x64
kunai-linux-x64.tar.gz
kunai-linux-x64.tar.zst
kunai-linux-arm64
kunai-linux-arm64.tar.gz
kunai-linux-arm64.tar.zst
kunai-linux-x64-musl
kunai-linux-x64-musl.tar.gz
kunai-linux-x64-musl.tar.zst
kunai-linux-arm64-musl
kunai-linux-arm64-musl.tar.gz
kunai-linux-arm64-musl.tar.zst
kunai-android-arm64
kunai-android-arm64.tar.gz
kunai-android-arm64.tar.zst
kunai-android-x64
kunai-android-x64.tar.gz
kunai-android-x64.tar.zst
kunai-darwin-x64
kunai-darwin-x64.tar.gz
kunai-darwin-x64.tar.zst
kunai-darwin-arm64
kunai-darwin-arm64.tar.gz
kunai-darwin-arm64.tar.zst
kunai-windows-x64.exe
kunai-windows-x64.zip
kunai-windows-arm64.exe
kunai-windows-arm64.zip
SHA256SUMS
SHA256SUMS.archives
```

For the 0.3.0 compatibility bridge, legacy `SHA256SUMS` continues to hash raw
standalone binaries so already-published installers and updaters remain
functional. `SHA256SUMS.archives` hashes archives. Current installers and the
in-app updater consume the canonical archive first, then use the raw asset only
when an older release returns HTTP 404/410 for its archive metadata or asset.
Do not dispatch a release until the complete archive-consumer stack and these
protected preservation gates are green.

A release may also carry small updates: `<program>.from-<previous version>.zst`,
listed in `SHA256SUMS.differences`. The publish job makes them from the previous
release while the new one is a draft. The updater tries them first and falls back
to the archive whatever goes wrong, so they are never required and a failure there
does not stop a release. The rebuilt program must match the signed `SHA256SUMS`.

The blocking native matrix downloads this preserved candidate on Linux, macOS,
and Windows. Each host serves only its exact archive and both checksum
manifests from a loopback fixture, runs the checked-out production installer in
an isolated profile, verifies the published archive provenance, and executes
the installed launcher with `--version` and `--help`. It also executes the raw
candidate separately for compatibility; the installer proof cannot silently
fall back because the fixture never exposes that raw asset. The x64 and arm64
Linux runners repeat the production `install.sh` archive path inside native
Alpine containers for both musl builds, also with the raw fallback withheld.

`release:pack` is:

```sh
mkdir -p .release-candidate && ROOT="$PWD" && \
  (cd apps/cli/dist/npm && bun pm pack --ignore-scripts --quiet --filename "$ROOT/.release-candidate/kunai-npm.tgz")
```

### 3. Confirmation gate (still no publish)

Job **`confirmation`** waits for the candidate, installer, README-command,
live-provider, native-platform, and native-provenance gates. It downloads the
preserved candidate by artifact id, pulls the provider signoff artifact from
`provider_signoff_run_id`, verifies the downloaded `native/` directory
immediately before the confirmation boundary, verifies every native attestation
against the release workflow and candidate commit, and runs:

```sh
bun run release:confirmation:check -- \
  --version <version> \
  --commit <sha> \
  --provider-evidence artifacts/release-provider-signoff.json \
  --provider-signoff-run-id <run_id> \
  --binary-dir .release-download/native
```

Expected machine-readable `ready-for-confirmation` JSON. Nothing has been published yet.

### 4. Protected publication (no rebuild)

Job **`publish`** needs `confirmation` and declares `environment: release-production`. After approval it:

1. Downloads the preserved candidate artifact (does **not** rebuild, re-pack,
   or recompress native assets)
2. Reverifies the exact native directory and all 30 attestations, before npm
   publication, against the
   expected version, release workflow, main-branch ref, and candidate commit
3. Runs `bun run release`, whose npm publisher works in three phases: it
   decides every preserved platform-package tarball against the registry
   before writing any (a conflicting version anywhere halts with nothing new
   published), writes every missing platform package back to back and waits
   out one shared visibility window for the set, and only once all ten are
   read back with the expected integrity writes the exact-version launcher and
   waits for it. Every write uses npm provenance. npm applies a publish
   asynchronously — 0.3.0 saw one package take seven minutes to become
   visible — so the window backs off from 3s to 30s for about ten minutes, and
   a write is reissued only after a whole window still shows nothing (npm's
   refusal to overwrite then counts as confirmation). A staged write is not a
   publish: the publisher fails immediately rather than waiting or reissuing it

   If the job stops with `npm STAGED <name>@<version> instead of publishing
   it`, recover the exact staged package before rerunning the failed job:
   either approve the existing stage with `npm stage list <name>` followed by
   `npm stage approve <id>`, or download the
   `kunai-release-candidate-<version>-<sha>` artifact and publish that exact
   preserved tarball with `npm publish <tgz> --access public --otp=…`. The
   launcher tarball is `kunai-npm.tgz`; platform tarballs are under
   `npm-platform/`. Then rerun the failed job; unchanged packages reconcile as
   already published and publication resumes at the missing ones.

4. Retries `npm view` for the launcher and all ten platform packages until
   every exact version is visible, then performs a clean registry install and
   launcher smoke
5. Creates annotated tag `v<version>` and pushes it, via
   `.github/scripts/create-canonical-tag.sh` — idempotent for a re-dispatch of
   the same version, and refusing to move a tag that points elsewhere
6. Reverifies the same downloaded native directory and provenance again,
   immediately before creating a **draft** GitHub release (`make_latest: false`)
   with its 30 files
7. `bun run scripts/verify-github-release-assets.ts <tag> --expect-draft …`
   downloads the draft assets and verifies their bytes and attestations
8. Promotes immediately after that draft-byte verification:
   `gh release edit <tag> --draft=false --latest`
9. Proves the release is public, then downloads and verifies its bytes and
   attestations again
10. Installs through the published `install.sh` in a sandboxed profile and
    asserts the activated binary reports `<version>`. This runs last because
    `install.sh` resolves the version from `releases/latest`, which excludes
    drafts — before promotion it would install the _previous_ release, so no
    earlier job can cover the recommended route

### 5. Metadata after public verification

Job **`metadata`** runs only after publish succeeds:

```sh
bun run scripts/set-release-status.ts <version> published <UTC-ISO>
```

Then focused release-artifact tests and `release:notes:check` run before a narrow PR containing `.release/kunai-v<version>.json` is opened against main. The branch is keyed by version and workflow run ID, so retrying the metadata job reuses its review branch. Main is updated only through review and required checks. GitHub may require a maintainer to approve workflow runs for this bot-created PR.

## Ship a source fix without a release

Merge the fix. The "Source updates" workflow builds the sources, tries each one
and lists the result in its summary, then waits. Approve the
`release-production` deployment and installed apps get the fix within six hours,
or as soon as they notice that the source is down.

If a published pack is bad, revert the commit and approve the next run. To stop
new installs of it at once: `gh release delete-asset provider-manifest sources.json`.

## Enroll the release signing key

**Quick path:** `bun scripts/setup-signing-keys.ts` does every step below for
both keys, the release checksum key and the provider hotfix manifest key. It
keeps the private keys out of the checkout and off stdout (mode 0600 backups on
Linux and macOS; on Windows the user-profile ACL protects them, so run it as
the maintainer account; in
`~/.kunai-signing-keys-<date>`, or `--backup-dir`), pipes them into the
`release-production` environment secrets with `gh`, and writes only the public
pins (`release-key.json`, `provider-manifest-pin.json`) for you to review and
commit. It refuses to run when a key is already pinned. `--skip-secrets` writes
the pins and backups without touching GitHub.

Publish a hotfix manifest by signing it with
`bun scripts/sign-provider-manifest.ts sign --key <manifest.pem> --key-id <id>`
and uploading it to the `provider-manifest` prerelease (create it once with the
command the setup script prints; a prerelease never becomes `releases/latest`):
`gh release upload provider-manifest provider-manifest.json --clobber`.

The manual steps, for reference:

On a trusted maintainer machine, generate an Ed25519 key outside the checkout.
Protect the private backup. Store the PEM as an environment secret scoped to
`release-production` with required reviewers. Commit only the public DER/SPKI
base64 string in `apps/cli/src/services/update/release-key.json` as
`ed25519Spki`. Review that pin before building the first signed candidate.

```sh
umask 077
keydir="$(mktemp -d)"
openssl genpkey -algorithm ED25519 -out "$keydir/checksums.pem"
gh secret set KUNAI_CHECKSUM_SIGNING_KEY --repo KitsuneKode/kunai --env release-production < "$keydir/checksums.pem"
openssl pkey -in "$keydir/checksums.pem" -pubout -outform DER | openssl base64 -A
```

The build embeds the public key in native clients. The protected publish job
signs a version-bound statement for each manifest and verifies each signature
against the committed pin before npm publication. It rejects a missing or
mismatched key.

Installer smoke builds in CI cannot sign with that key, so they embed a
throwaway one instead: `KUNAI_SMOKE_RELEASE_KEY_SPKI` replaces the pin at build
time and `prepare-fixture.sh` signs the mock release with the matching private
half (`apps/cli/test/docker/native-installer/smoke-key.sh`). The smoke upgrade
therefore runs with signature verification on. Three guards keep that key out
of a release: `smokeReleaseKeyDefine` throws under the `Release` workflow, the
variable is part of turbo's `build:binaries` hash so a cached smoke build is
never replayed, and `verify-release-binaries.sh` fails a full build whose raw
binaries do not embed the pin.

### Signed statement format (`kunai-release-manifest v1`)

`SHA256SUMS.sig`, `SHA256SUMS.archives.sig` and `SHA256SUMS.differences.sig` are
raw 64-byte Ed25519 signatures. None covers the manifest bytes directly. Each covers this
statement, ASCII, LF line endings, one trailing LF, nothing else:

```text
kunai-release-manifest v1
version: <X.Y.Z>
file: <SHA256SUMS | SHA256SUMS.archives | SHA256SUMS.differences>
sha256: <64 lowercase hex digits: SHA-256 of the manifest bytes>
```

`version` is the exact canonical release version with no `v` prefix. Verifiers
never parse a signed document. The updater, `install.sh` and `install.ps1` each
rebuild the statement from the version they resolved or were asked for, the
manifest name they requested, and the SHA-256 of the bytes they downloaded, then
verify the signature over it. This happens before any archive is extracted or
any version is activated. As a result:

- An old release's signed manifests, served at a newer tag, are rejected. The
  attacker would need the signing key to restate the old sums for the new
  version.
- A signature for one manifest does not verify the other.
- No spelling variant verifies: CRLF, trailing spaces, a repeated line, a `v`
  prefix, upper-case hex or a missing final newline all fail.

The single implementation is `releaseManifestStatement` in
`apps/cli/src/services/update/checksum-signature.ts`. The installers re-spell it
in shell, so change all three together. A change to the format needs a new
`v2` line and a client transition. The branded installer build embeds the same pin once the first signed
release is recorded as published. Raw checkout scripts are unkeyed templates.
Keep the key stable across releases. A new pin requires a transition for clients
that already trust the old key.

## Install and update markers

Every release also carries `install.marker` and `update.marker`: fixed,
version-free bytes rendered by `scripts/packaging/release-markers.ts` in the
publish job, uploaded with the draft, and required (and byte-verified) by
`verify-github-release-assets.ts`. They are not signed channel files, so the
metadata and package-channel jobs, which re-verify channels for any tag
including ones published before markers existed, never look for them.

`install.sh` and `install.ps1` fetch `install.marker` once after a successful
fresh binary install, and `update.marker` when they replaced another version
(a same-version reinstall fetches neither); the native updater fetches
`update.marker` once after a verified activation. GitHub's per-asset `download_count` is the whole
measurement: Kunai receives nothing. Each fetch is one attempt with a short
timeout, failures are silent. Markers are opt-in: only an install whose
config has usage analytics `enabled` fetches one, so a first install never
does, and even then `DO_NOT_TRACK`, `CI` and `KUNAI_NO_MARKER` skip it. The user-facing statement is in
`docs/users/reliability-and-privacy.mdx`; the contract is
`.docs/analytics-privacy-contract.md`.

## Package channels (Homebrew, Scoop, AUR)

The release workflow uploads the two key-pinned standalone installers,
`kunai.rb`, `kunai.json` and `PKGBUILD` with the signed manifests. Draft and public verification reproduce the recipes
from the release archive hashes and the tagged source license. After public
verification the metadata PR updates `Formula/kunai.rb` and `bucket/kunai.json`.
Merging it advances both in-repository channels, without a separate publishing
token. Redeploy the docs site from that commit to serve the keyed bootstrap
scripts at the branded URLs.

The Scoop manifest carries no `checkver` or `autoupdate` block. Scoop's
autoupdate would take hashes from the unsigned `SHA256SUMS.archives` of whatever
tag GitHub reports, so it would skip the signature. A Scoop version reaches
users only through that reviewed manifest commit, the same path as the Homebrew
formula.

The optional Package channels workflow can mirror signed releases to the
external tap and bucket with `PACKAGE_CHANNELS_TOKEN`, or to a registered AUR
package with `AUR_SSH_PRIVATE_KEY`. The downloadable PKGBUILD works independently
of AUR registration.

## npm publication recovery

If publication stops partway through the eleven-package set, rerun the same
Release workflow with the **same version**. The publisher reconciles the
preserved candidate against npm in canonical order:

- an absent version is published;
- an existing version with identical npm integrity is verified and skipped;
- an existing version with different integrity halts the release;
- all ten platform packages are reconciled before `@kitsunekode/kunai`.

Do not unpublish, overwrite, or hand-increment a partial candidate. The launcher
stays last so users can never resolve it before its exact-version platform
packages exist.

Recovery works past the tag, too. Everything after the canonical tag — draft
creation, draft asset verification, promotion, public verification, the
published `install.sh` smoke — is reached only once `v<version>` exists, so a
failure there is exactly what this path is for. `.github/scripts/create-canonical-tag.sh`
skips a tag already on the released commit and refuses one pointing anywhere
else; it never moves a ref, because a published tag's commit is already baked
into checksums, attestations, and `releases/download/v<version>/…` URLs. A
conflict there means the tag shipped from a different commit: investigate, then
release the fix as the next version.

Rerunning the failed job reuses the preserved candidate and is always safe. A
fresh dispatch rebuilds the candidate, which is also safe **provided nothing
that lands inside a published tarball changed** — the platform packages contain
only `package.json`, `README.md`, and `bin/kunai`, and the launcher only
`package.json`, `LICENSE`, `README.md`, and `dist/npm-launcher.mjs`. The binary
build is reproducible: during the 0.3.0 recovery a rebuild on a different
machine at a different commit produced
`sha512-WLWicFJHn7Hpt…HQS2dw==` for `kunai-linux-x64@0.3.0`, byte-identical to
what was already published, so it reconciled as a skip.

Fixing the release machinery — a workflow file, `scripts/publish-npm-release.ts`,
a gate script — does not touch those tarballs, so a dispatch carrying only such
a fix reconciles cleanly against whatever is already live. Changing anything the
tarball carries does not: a new `homepage` in `apps/cli/package.json` propagates
into all eleven manifests, and a version already on npm would then halt the
release on the integrity rule above. Land that kind of change in the next
version instead.

Verify before dispatching rather than discovering it at the publish step:

```sh
npm view @kitsunekode/kunai-linux-x64@<version> dist.integrity
npm pack --json --dry-run --ignore-scripts apps/cli/dist/npm-platform/linux-x64
```

Do not cancel the publish job while it is waiting on npm. "Not visible yet"
lines are the registry applying a write it has already accepted, and the
publisher will wait about ten minutes for the set before it gives up on its
own. Cancelling mid-wait costs another candidate build, another
`release-production` approval, and — because the publish job pins
`origin/main` — is invalidated anyway by the next merge.

Because the publish job pins `HEAD == origin/main`, merging anything to main
while a Release run is waiting for approval invalidates that run. Dispatch the
release when main is quiet, approve once, and let it finish.

## Metadata PR recovery

The metadata job uses `GITHUB_TOKEN` with contents and pull-request write
permissions. Repository Actions settings must allow GitHub Actions to create
pull requests. It never pushes directly to main or needs a protection bypass.

1. Confirm npm, tag `vX.Y.Z`, and the public GitHub release are already correct.
2. Rerun only the failed metadata job. If the review branch was pushed before PR
   creation failed, the helper reuses it without another commit or publication.
3. Open the resulting PR, approve bot-created workflow runs if GitHub requests
   it, review the metadata diff, and merge after required checks pass.
4. If the metadata PR was closed without merging, reopen it or create a reviewed
   replacement. A closed PR is not evidence that main records publication.

Do not rerun publication solely to repair metadata, force-push, or bypass main's
required checks. If automation is unavailable, make the same narrow metadata
change on a new branch and open a PR manually.

## Related automation

- **Release Guard** (`.github/workflows/release-guard.yml`): PR-time check that `package.json`, both changelogs, pending changesets, and installer/release paths agree.
- **CI** (`.github/workflows/ci.yml`): parallel Turbo jobs; installer Docker smoke when installer paths change.
- `version:packages` runs `changeset version`, synchronizes native platform pins, refreshes `bun.lock` without installing packages or running lifecycle scripts, mirrors the changelog, and regenerates `.release/kunai-v*.md` / `.json` via `bun run release:notes`.

**npm vs GitHub Release artifacts:** npm publishes the preserved
`kunai-npm.tgz` (allowlisted launcher files only). The eighteen archives and ten
raw standalone binaries ship only via the GitHub release — `bun run pkg:check`
fails if `dist/bin/` appears in the npm tarball.

## GitHub release tags

Prefer tag `vX.Y.Z` created by the **publish** job with the 30 required native
assets (10 compatibility archives + 8 `.tar.zst` archives + 10 raw binaries + 2
checksum manifests). Release notes body
comes from `.release/kunai-vX.Y.Z.md`. Avoid duplicate
`@kitsunekode/kunai@X.Y.Z` releases with empty bodies.

## Local release utilities

- `bun run changeset` → create release intent files
- `bun run version:packages` → apply pending versions + update both changelogs + staged `.release` notes
- `bun run release:pack` → write `.release-candidate/kunai-npm.tgz` (same packing path CI uses)
- `bun run release` → reconcile/publish the ten preserved platform tarballs,
  then the preserved launcher tarball last, using npm trusted publishing and
  provenance (CI publish job in practice)
- `bun run guard` → verify version ↔ changelog sync locally (also runs on pre-commit when release files change)
- `bun run scripts/set-release-status.ts` → flip staged / published / withdrawn on one artifact

## Platform-focused release notes checklist

Use this structure in changeset summaries/changelog notes:

- **Linux:** distro/package-manager notes, shell requirements, mpv / yt-dlp / optional ffprobe / terminal caveats.
- **macOS:** Homebrew/manual install notes, permissions/signing caveats.
- **Windows:** WSL/native support status, path/shell caveats.
- **Shared:** behavior changes, migration steps, known limitations.

Dependency truth-sync before publish:

- Root README, npm README, and quickstart must agree on required runtime (`mpv`) and optional runtime (`yt-dlp`, optional `ffprobe`, terminal image stack).
- If dependency guidance changes, include platform install snippets for Linux/macOS and Windows package-manager options.
- Confirm default download path docs match runtime storage paths.

## Reconciling a bad release (emergency only)

If a version was hand-shipped without a changeset (e.g. historical drift):

1. Align `apps/cli/package.json`, `apps/cli/CHANGELOG.md`, and root `CHANGELOG.md` manually.
2. Run `bun run guard` — it must pass.
3. Fix `.release` status with `set-release-status.ts` (`published` / `withdrawn` as appropriate).
4. Resume normal changeset → version PR → dispatch promotion for the next version; do not hand-bump again.
