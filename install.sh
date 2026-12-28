#!/usr/bin/env bash
# Kunai installer — binary-first, channel-aware, cross-platform.
#
# Usage:
#   curl -fsSL https://kunai.kitsunekode.in/install.sh | bash
#   ./install.sh [--method binary|npm|bun|source] [--version X.Y.Z] [--yes] [--dry-run]
#                [--skip-deps] [--skip-path-update]
#
# PATH is persisted to your shell rc file unless --skip-path-update (or
# KUNAI_SKIP_PATH_UPDATE=1) is set. The block is delimited and written once.
#
# Every flag also has an environment fallback for pipes and containers:
# KUNAI_INSTALL_METHOD, KUNAI_INSTALL_VERSION, KUNAI_INSTALL_YES,
# KUNAI_INSTALL_DRY_RUN, KUNAI_SKIP_DEPS, KUNAI_SKIP_PATH_UPDATE. Installing as
# root is refused unless KUNAI_INSTALL_ALLOW_ROOT=1 — a sudo install lands in
# /root and the user never gets kunai on PATH.
#
# KUNAI_CONFIG_DIR selects a dedicated profile root (absolute only): config,
# data, cache and bin resolve as <root>/config, <root>/data, <root>/cache and
# <root>/bin, matching the CLI's own layout under the same variable.
#
# Installs Kunai only. After install, use `kunai upgrade` and `kunai uninstall`
# for lifecycle — the install script does not remove or update an install.
#
# Native binary layout (keep in sync with apps/cli/src/services/update/native-installer/install-layout.ts):
#   {dataDir}/versions/{semver}/kunai     versioned binary
#   {dataDir}/versions/{semver}/version.json  per-version metadata
#   {dataDir}/locks/{semver}.lock         install lock
#   {dataDir}/locks/activation.lock       shared launcher/manifest lock
#   {dataDir}.lifecycle.lock              purge-safe uninstall guard
#   {dataDir}/transactions/{id}.json     install transaction
#   {cacheDir}/staging/{semver}/txn-…    unique download staging
#   {binDir}/kunai                       launcher symlink -> versioned binary
#   {configDir}/install.json             schema-2 ownership/provenance manifest
set -euo pipefail

readonly RELEASE_PUBLIC_KEY=''

KUNAI_REPO="${KUNAI_REPO:-https://github.com/KitsuneKode/kunai.git}"
KUNAI_PACKAGE="${KUNAI_PACKAGE:-@kitsunekode/kunai}"
KUNAI_DL_BASE="${KUNAI_DL_BASE:-https://github.com/KitsuneKode/kunai/releases}"
KUNAI_RELEASES_API="${KUNAI_RELEASES_API:-https://api.github.com/repos/KitsuneKode/kunai/releases/latest}"
SOURCE_DIR="${KUNAI_SOURCE_DIR:-${KUNAI_INSTALL_DIR:-$HOME/.local/src/kunai}}"

# Bounded download policy (mirrors DEFAULT_BINARY_DOWNLOAD_POLICY).
DOWNLOAD_CONNECT_TIMEOUT="${KUNAI_DOWNLOAD_CONNECT_TIMEOUT:-15}"
DOWNLOAD_TOTAL_SECONDS="${KUNAI_DOWNLOAD_TOTAL_SECONDS:-300}"
DOWNLOAD_SPEED_TIME="${KUNAI_DOWNLOAD_SPEED_TIME:-30}"
DOWNLOAD_SPEED_LIMIT="${KUNAI_DOWNLOAD_SPEED_LIMIT:-1}"
DOWNLOAD_MAX_BYTES="${KUNAI_DOWNLOAD_MAX_BYTES:-268435456}"
DOWNLOAD_ARCHIVE_MAX_BYTES="${KUNAI_DOWNLOAD_ARCHIVE_MAX_BYTES:-67108864}"
EXTRACTED_BINARY_MAX_BYTES="${KUNAI_EXTRACTED_BINARY_MAX_BYTES:-134217728}"
ARCHIVE_TAR_COMMAND="${KUNAI_ARCHIVE_TAR_COMMAND:-tar}"
DOWNLOAD_CHECKSUM_MAX_BYTES="${KUNAI_DOWNLOAD_CHECKSUM_MAX_BYTES:-1048576}"
DOWNLOAD_MAX_ATTEMPTS="${KUNAI_DOWNLOAD_MAX_ATTEMPTS:-3}"
DOWNLOAD_RETRY_BASE_MS="${KUNAI_DOWNLOAD_RETRY_BASE_MS:-1000}"
# Only the platform binary and its archive are worth a progress line; the two
# checksum manifests are a few hundred bytes and finish before a bar could
# render. Their cap is the natural boundary, so anything allowed to exceed it
# is a payload download.
DOWNLOAD_PROGRESS_MIN_BYTES="${KUNAI_DOWNLOAD_PROGRESS_MIN_BYTES:-1048576}"
# Set once report_path_winner has named a conflicting install, so the PATH
# success line does not immediately contradict the warning above it.
PATH_CONFLICT_REPORTED=0
# The rc file that puts kunai on PATH, when this shell does not have it yet.
ACTIVATE_WITH=""
ACTIVATION_LOCK_TIMEOUT_MS="${KUNAI_ACTIVATION_LOCK_TIMEOUT_MS:-10000}"
ACTIVATION_LOCK_POLL_MS="${KUNAI_ACTIVATION_LOCK_POLL_MS:-50}"
ACTIVATION_LOCK_CORRUPT_GRACE_MS="${KUNAI_ACTIVATION_LOCK_CORRUPT_GRACE_MS:-250}"
ACTIVATION_LOCK_OWNER_ID=""
INSTALL_TXN_PATH=""
INSTALL_VERSION_LOCK_PATH=""
INSTALL_STAGING_PATH=""
INSTALL_ACTIVATION_LOCK_PATH=""
INSTALL_ACTIVATION_LOCK_HELD=0
INSTALL_LAUNCHER_ACTIVATED=0
INSTALL_PRESERVE_LAUNCHER_SNAPSHOT=0
LAUNCHER_SNAPSHOT_KIND="missing"
LAUNCHER_SNAPSHOT_TARGET=""
LAUNCHER_SNAPSHOT_BACKUP=""
BOUNDED_DOWNLOAD_HTTP_STATUS=""

is_android_host() {
	[[ -n "${TERMUX_VERSION:-}" || -n "${ANDROID_ROOT:-}" || "${PREFIX:-}" == *com.termux* ]]
}

case "$(uname -s)" in
Darwin) HOST_OS="darwin" ;;
Linux)
	if is_android_host; then
		HOST_OS="android"
	else
		HOST_OS="linux"
	fi
	;;
*) HOST_OS="unknown" ;;
esac

# Lexically normalize an absolute path: resolve `.` and `..`, collapse empty
# components and trailing separators. Pure string work — never touches the
# filesystem — and bash 3.2 safe (no array expansion of empty arrays).
normalize_profile_path() {
	local in="$1" out="" part
	while [[ "$in" == */* ]]; do
		part="${in%%/*}"
		in="${in#*/}"
		case "$part" in
		'' | .) ;;
		..) out="${out%/*}" ;;
		*) out="$out/$part" ;;
		esac
	done
	case "$in" in
	'' | .) ;;
	..) out="${out%/*}" ;;
	*) out="$out/$in" ;;
	esac
	printf '%s' "${out:-/}"
}

# Resolve symlinks through the nearest existing ancestor, then re-append the
# remainder — the path a real filesystem write would land on. Re-normalizes the
# concatenation so a `..` suffix cannot escape the resolved ancestor.
physical_profile_path() {
	local target="$1" probe="$1" parent
	while [[ ! -d "$probe" && "$probe" != / ]]; do
		probe="${probe%/*}"
		[[ -z "$probe" ]] && probe=/
	done
	[[ -d "$probe" ]] || return 1
	parent="$(cd -P -- "$probe" && pwd -P)" || return 1
	normalize_profile_path "${parent%/}${target#"$probe"}"
}

# `path_contains parent child`: child equals parent or sits under it. macOS
# defaults to a case-insensitive volume, so comparisons are conservative there.
path_contains() (
	[[ "$HOST_OS" != darwin ]] || shopt -s nocasematch
	[[ "$2" == "${1%/}" || "$2" == "${1%/}/"* ]]
)

fail_profile() {
	local display="${KUNAI_CONFIG_DIR:-}"
	printf 'KUNAI_CONFIG_DIR=%s %s\n' "${display//[[:cntrl:]]/?}" "$1" >&2
	exit 2
}

PROFILE_DIR=""
# KUNAI_CONFIG_DIR selects a dedicated profile root on desktop hosts. The
# checks below mirror checkDesktopProfile in packages/storage/src/paths.ts:
# lexical containment first (before any side effect), physical containment and
# ownership once the install actually runs. Android keeps its app-owned HOME
# layout and ignores the override entirely.
if [[ "$HOST_OS" != android && ${KUNAI_CONFIG_DIR+x} ]]; then
	[[ -n "$KUNAI_CONFIG_DIR" && "$KUNAI_CONFIG_DIR" == /* &&
		"$KUNAI_CONFIG_DIR" != *[[:cntrl:]]* ]] ||
		fail_profile 'must be an absolute path to a Kunai profile directory'
	PROFILE_DIR="$(normalize_profile_path "$KUNAI_CONFIG_DIR")"

	# A profile root at the filesystem root, at HOME, or above HOME would own
	# more than a Kunai profile.
	[[ "$PROFILE_DIR" == / ]] && fail_profile 'must not be the filesystem root'
	[[ -n "${HOME:-}" && "$HOME" == /* ]] && {
		_norm_home="$(normalize_profile_path "$HOME")"
		path_contains "$PROFILE_DIR" "$_norm_home" &&
			fail_profile 'must not be a home directory or an ancestor of home'
	}

	# Platform defaults are derived independently of the installer-only
	# KUNAI_DATA_DIR/KUNAI_CACHE_DIR overrides — a profile may not equal,
	# contain, or sit inside any of them.
	if [[ "$HOST_OS" == darwin ]]; then
		_default_roots=(
			"$HOME/Library/Application Support/kunai"
			"$HOME/Library/Caches/kunai"
		)
	else
		_default_roots=(
			"${XDG_CONFIG_HOME:-$HOME/.config}/kunai"
			"${XDG_DATA_HOME:-$HOME/.local/share}/kunai"
			"${XDG_CACHE_HOME:-$HOME/.cache}/kunai"
		)
	fi
	_default_roots+=("${TMPDIR:-/tmp}/kunai")
	for _d in "${_default_roots[@]}"; do
		_nd="$(normalize_profile_path "$_d")"
		if path_contains "$_nd" "$PROFILE_DIR" || path_contains "$PROFILE_DIR" "$_nd"; then
			fail_profile 'overlaps a platform-default Kunai directory'
		fi
	done

	CONFIG_DIR="$PROFILE_DIR/config"
	DATA_DIR="$PROFILE_DIR/data"
	CACHE_DIR="$PROFILE_DIR/cache"
	# Explicit data/cache overrides are still accepted, but only when they name
	# exactly the derived profile directories — a differing one would split the
	# layout the CLI resolves from the same variable.
	if [[ ${KUNAI_DATA_DIR+x} ]] &&
		{ [[ "$KUNAI_DATA_DIR" != /* ]] ||
			[[ "$(normalize_profile_path "$KUNAI_DATA_DIR")" != "$DATA_DIR" ]]; }; then
		fail_profile 'KUNAI_DATA_DIR must equal the profile data directory'
	fi
	if [[ ${KUNAI_CACHE_DIR+x} ]] &&
		{ [[ "$KUNAI_CACHE_DIR" != /* ]] ||
			[[ "$(normalize_profile_path "$KUNAI_CACHE_DIR")" != "$CACHE_DIR" ]]; }; then
		fail_profile 'KUNAI_CACHE_DIR must equal the profile cache directory'
	fi
fi

if [[ -n "$PROFILE_DIR" ]]; then
	# A profile owns its launcher directory outright — an explicit bin override
	# that names anything else would split the layout the CLI resolves from the
	# same variable.
	BIN_DIR="$PROFILE_DIR/bin"
	if [[ ${KUNAI_BIN_DIR+x} ]] &&
		{ [[ "$KUNAI_BIN_DIR" != /* ]] ||
			[[ "$(normalize_profile_path "$KUNAI_BIN_DIR")" != "$BIN_DIR" ]]; }; then
		fail_profile 'KUNAI_BIN_DIR must equal the profile bin directory'
	fi
elif [[ -n "${KUNAI_BIN_DIR:-}" ]]; then
	BIN_DIR="$KUNAI_BIN_DIR"
elif [[ "$HOST_OS" == android && -n "${PREFIX:-}" ]]; then
	BIN_DIR="$PREFIX/bin"
else
	BIN_DIR="$HOME/.local/bin"
fi

[[ "$ACTIVATION_LOCK_TIMEOUT_MS" =~ ^[0-9]+$ ]] || ACTIVATION_LOCK_TIMEOUT_MS=10000
[[ "$ACTIVATION_LOCK_POLL_MS" =~ ^[0-9]+$ ]] || ACTIVATION_LOCK_POLL_MS=50
[[ "$ACTIVATION_LOCK_CORRUPT_GRACE_MS" =~ ^[0-9]+$ ]] || ACTIVATION_LOCK_CORRUPT_GRACE_MS=250
((ACTIVATION_LOCK_POLL_MS > 0)) || ACTIVATION_LOCK_POLL_MS=1

# The profile branch above already set CONFIG_DIR/DATA_DIR/CACHE_DIR; without
# a profile, KUNAI_DATA_DIR / KUNAI_CACHE_DIR remain installer-only overrides —
# the CLI itself always derives data and cache from the platform defaults.
if [[ -n "$PROFILE_DIR" ]]; then
	:
elif [[ "$HOST_OS" == "darwin" ]]; then
	CONFIG_DIR="$HOME/Library/Application Support/kunai"
	DATA_DIR="${KUNAI_DATA_DIR:-$HOME/Library/Application Support/kunai}"
	CACHE_DIR="${KUNAI_CACHE_DIR:-$HOME/Library/Caches/kunai}"
else
	CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/kunai"
	DATA_DIR="${KUNAI_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/kunai}"
	CACHE_DIR="${KUNAI_CACHE_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/kunai}"
fi

# Read-only ownership probe shared by dry-run and real installs: lexical
# checks already ran above; here the *physical* root and its children are
# verified and the .kunai-profile marker is validated. Exits 0 for an owned or
# empty/absent root, 1 for anything else.
profile_marker_ok() {
	local marker="$PROFILE_DIR/.kunai-profile" bytes=''
	[[ -f "$marker" && ! -L "$marker" ]] || return 1
	# Pure-Bash exact-byte check (no `cmp` dependency — profile validation must
	# run on a bare PATH). `read -d ''` succeeds only on an embedded NUL and
	# strips it, so a "success" means the file could never have matched.
	if IFS= read -r -d '' bytes <"$marker"; then return 1; fi
	[[ "$bytes" == $'kunai-profile-v1\n' ]]
}

check_profile_filesystem() {
	[[ -n "$PROFILE_DIR" ]] || return 0

	# Re-check containment on the physical path so an aliased ancestor cannot
	# smuggle the profile inside home or a default dir. Fail closed.
	local phys phys_home
	phys="$(physical_profile_path "$PROFILE_DIR")" ||
		fail_profile 'could not resolve its on-disk location'
	[[ "$phys" == / ]] && fail_profile 'must not resolve to the filesystem root'
	if [[ -n "${HOME:-}" && "$HOME" == /* ]]; then
		phys_home="$(physical_profile_path "$(normalize_profile_path "$HOME")")" ||
			fail_profile 'could not resolve the home directory'
		path_contains "$phys" "$phys_home" &&
			fail_profile 'must not be a home directory or an ancestor of home'
	fi
	for _d in "${_default_roots[@]}"; do
		_nd="$(physical_profile_path "$(normalize_profile_path "$_d")")" ||
			fail_profile 'could not resolve a platform-default Kunai directory'
		if path_contains "$_nd" "$phys" || path_contains "$phys" "$_nd"; then
			fail_profile 'overlaps a platform-default Kunai directory'
		fi
	done

	[[ -L "$PROFILE_DIR" ]] && fail_profile 'must not be a symlink'
	[[ -e "$PROFILE_DIR" && ! -d "$PROFILE_DIR" ]] &&
		fail_profile 'is not a regular directory'
	for _c in config data cache tmp bin; do
		if [[ -L "$PROFILE_DIR/$_c" || (-e "$PROFILE_DIR/$_c" && ! -d "$PROFILE_DIR/$_c") ]]; then
			fail_profile "has a non-directory or symlink at $_c"
		fi
	done

	if profile_marker_ok; then return 0; fi
	# An absent or empty root may be claimed on install; a nonempty unmarked
	# root belongs to something else and is refused even on dry-run. A glob
	# keeps this free of external `find` portability; an unreadable root is a
	# failure, never an "empty" root.
	if [[ -d "$PROFILE_DIR" ]]; then
		[[ -r "$PROFILE_DIR" && -x "$PROFILE_DIR" ]] ||
			fail_profile 'could not inspect its contents'
		local entry
		for entry in "$PROFILE_DIR"/* "$PROFILE_DIR"/.[!.]* "$PROFILE_DIR"/..?*; do
			if [[ -e "$entry" || -L "$entry" ]]; then
				fail_profile 'has no valid .kunai-profile ownership marker'
			fi
		done
	fi
	return 0
}

# Claim an empty/absent profile root for a real install. Dry-run never writes.
claim_profile_root() {
	[[ -n "$PROFILE_DIR" ]] || return 0
	check_profile_filesystem
	profile_marker_ok && return 0
	mkdir -p -- "$PROFILE_DIR" || fail_profile 'could not be created'
	(
		umask 077
		set -o noclobber
		printf '%s\n' kunai-profile-v1 >"$PROFILE_DIR/.kunai-profile"
	) 2>/dev/null || profile_marker_ok ||
		fail_profile 'has no valid .kunai-profile ownership marker'
}

# Flag values fall back to the environment the way install.ps1's parameters do —
# `irm | iex` and containers cannot pass switches, so both installers honor the
# same variables (`KUNAI_INSTALL_*`, `KUNAI_SKIP_*`). Flags still win when both
# are set.
METHOD="${KUNAI_INSTALL_METHOD:-binary}"
VERSION="${KUNAI_INSTALL_VERSION:-latest}"
DRY="${KUNAI_INSTALL_DRY_RUN:-0}"
YES="${KUNAI_INSTALL_YES:-0}"
SKIP_DEPS="${KUNAI_SKIP_DEPS:-0}"
# Parity with install.ps1's -SkipPathUpdate: managed and sandboxed environments
# own PATH themselves and must not have their shell rc files written to.
SKIP_PATH_UPDATE="${KUNAI_SKIP_PATH_UPDATE:-0}"
for _v in DRY YES SKIP_DEPS SKIP_PATH_UPDATE; do
	case "${!_v}" in 1 | true | TRUE | yes | YES | y | Y) printf -v "$_v" 1 ;; *) printf -v "$_v" 0 ;; esac
done
unset _v

# Colour is for a person at a terminal. A log or a pipe gets plain words.
if [[ -t 1 && -z "${NO_COLOR:-}" && "${TERM:-dumb}" != dumb ]]; then PRETTY=1; else PRETTY=0; fi
styled() { if [[ "$PRETTY" == 1 ]]; then printf '\033[%sm%s\033[0m\n' "$1" "$2"; else printf '%s\n' "$2"; fi; }
bold() { styled 1 "$*"; }
info() { printf '→ %s\n' "$*"; }
warn() { styled 33 "! $*"; }
err() { printf '✗ %s\n' "$*" >&2; }
have() { command -v "$1" >/dev/null 2>&1; }

# Kanna, in half blocks. Colours by number, which every colour terminal has.
greet() {
	local title="$1" line="$2"
	if [[ "$PRETTY" != 1 ]]; then
		printf '%s\n' "$title"
		return 0
	fi
	title=$'\033[1m'"$title"$'\033[0m'
	{
		printf '\n'
		printf '\033[0m \033[0;38;5;211m█\033[38;5;211;48;5;224m▀\033[0;38;5;211m▄\033[0m     \033[0;38;5;211m▄\033[38;5;211;48;5;224m▀\033[0;38;5;211m█\033[0m \033[0m%s\n' ""
		printf '\033[0;38;5;211m▄█\033[38;5;224;48;5;211m▀\033[0;38;5;211m███████\033[38;5;224;48;5;211m▀\033[0;38;5;211m█▄\033[0m%s\n' "  $title"
		printf '\033[0;38;5;211m███\033[0;38;5;235m█\033[0;38;5;211m█████\033[0;38;5;235m█\033[0;38;5;211m███\033[0m%s\n' "  $line"
		printf '\033[0;38;5;211m▀\033[0;38;5;224m█████\033[38;5;235;48;5;224m▀\033[0;38;5;224m█████\033[0;38;5;211m▀\033[0m%s\n' ""
		printf '\033[0m  \033[0;38;5;211m▀▀\033[0;38;5;224m▀▀▀▀▀\033[0;38;5;211m▀▀\033[0m  \033[0m%s\n' ""
	}
}

# A path the way a person would write it.
short_path() {
	case "$1" in
	"${HOME:-/nonexistent}"/*) printf '~%s' "${1#"$HOME"}" ;;
	*) printf '%s' "$1" ;;
	esac
}

# Prompt the user via the controlling terminal, so it still works under
# `curl … | bash` (where stdin is the script pipe, not the keyboard).
ask() {
	local question="$1" default="${2:-y}" reply
	# An explicit --yes is consent. Nothing else is.
	if [[ "$YES" == 1 ]]; then
		[[ "$default" == y ]]
		return
	fi
	# `-r /dev/tty` tests permission bits, not whether this process has a
	# controlling terminal: the node is crw-rw-rw- and passes `-r` even under
	# `curl … | bash` in CI, a container, or a sandbox, where opening it fails
	# with ENXIO. Opening it is the only honest test.
	# Redirections apply left to right, so stderr must be silenced *before* the
	# failing open or bash prints its own "No such device or address" first.
	if ! : 2>/dev/null </dev/tty; then
		warn "No terminal for: $question — skipping (pass --yes to accept, --skip-deps to silence)"
		return 1
	fi
	# A failed read must decline. The previous `|| true` swallowed the failure
	# and fell through to `${reply:-$default}`, which is how a prompt nobody
	# could answer turned into a yes and ran `sudo apt-get install` unattended.
	if ! read -r -p "$question [$default] " reply </dev/tty; then
		warn "No reply for: $question — skipping (pass --yes to accept)"
		return 1
	fi
	reply="${reply:-$default}"
	[[ "$reply" =~ ^([yY]|[yY][eE][sS])$ ]]
}

run() {
	if [[ "$DRY" == 1 ]]; then
		printf '→ [dry-run]'
		printf ' %q' "$@"
		printf '\n'
		return 0
	fi
	"$@"
}

require() { have "$1" || {
	err "$1 is required for this step. Install it or choose another --method."
	exit 1
}; }

canonical_path() {
	local path="$1" component
	local -a suffix=()

	[[ "$path" == /* ]] || path="$PWD/$path"
	while [[ ! -d "$path" ]]; do
		# ${arr[@]+...}: bash 3.2 (macOS) with `set -u` rejects an empty array.
		suffix=("$(basename "$path")" ${suffix[@]+"${suffix[@]}"})
		path="$(dirname "$path")"
	done
	path="$(cd -P "$path" && pwd -P)" || return 1

	for component in ${suffix[@]+"${suffix[@]}"}; do
		case "$component" in
		"" | .) ;;
		..) path="$(dirname "$path")" ;;
		*) path="$path/$component" ;;
		esac
	done
	printf '%s\n' "$path"
}

detect_os() {
	echo "$HOST_OS"
}

detect_arch() {
	case "$(uname -m)" in
	x86_64 | amd64) echo x64 ;;
	aarch64 | arm64) echo arm64 ;;
	*) echo unknown ;;
	esac
}

# Strict stable major.minor.patch — matches parseCanonicalVersion in version.ts.
parse_canonical_version() {
	local value="$1"
	[[ "$value" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || return 1
	printf '%s\n' "$value"
}

# Strip optional leading v/V then require canonical form.
normalize_requested_version() {
	local value="${1#"${1%%[![:space:]]*}"}"
	value="${value%"${value##*[![:space:]]}"}"
	value="${value#v}"
	value="${value#V}"
	parse_canonical_version "$value"
}

iso_now() {
	date -u +%Y-%m-%dT%H:%M:%SZ
}

json_escape() {
	local s="$1"
	s="${s//\\/\\\\}"
	s="${s//\"/\\\"}"
	s="${s//$'\n'/\\n}"
	s="${s//$'\r'/\\r}"
	s="${s//$'\t'/\\t}"
	printf '%s' "$s"
}

# Read and validate Kunai's version from package-manager-owned metadata.
read_owned_package_version() {
	local pkg_json="$1" name ver
	[[ -f "$pkg_json" ]] || return 1
	name="$(sed -n 's/.*"name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$pkg_json" | head -1)"
	[[ "$name" == "$KUNAI_PACKAGE" ]] || return 1
	ver="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$pkg_json" | head -1)"
	[[ -n "$ver" ]] && normalize_requested_version "$ver"
}

# Resolve canonical activeVersion from the selected owner's metadata only.
resolve_installed_package_version() {
	local owner="$1" root global_dir
	case "$owner" in
	npm)
		root="$(npm root -g 2>/dev/null)" || return 1
		[[ -n "$root" ]] || return 1
		read_owned_package_version "$root/$KUNAI_PACKAGE/package.json"
		;;
	bun)
		global_dir="${BUN_INSTALL_GLOBAL_DIR:-${BUN_INSTALL:-$HOME/.bun}/install/global}"
		read_owned_package_version "$global_dir/node_modules/$KUNAI_PACKAGE/package.json"
		;;
	source)
		root="$SOURCE_DIR"
		[[ ! -d "$root/apps/cli" ]] || root="$root/apps/cli"
		read_owned_package_version "$root/package.json"
		;;
	*) return 1 ;;
	esac
}

resolve_owned_package_launcher() {
	local owner="$1" prefix bin_dir
	case "$owner" in
	npm)
		prefix="$(npm prefix -g 2>/dev/null)" || return 1
		[[ -n "$prefix" ]] || return 1
		printf '%s\n' "$prefix/bin/kunai"
		;;
	bun | source)
		bin_dir="${BUN_INSTALL_BIN:-${BUN_INSTALL:-$HOME/.bun}/bin}"
		printf '%s\n' "$bin_dir/kunai"
		;;
	*) return 1 ;;
	esac
}

# After package install (or dry-run), produce a canonical activeVersion for the manifest.
finalize_package_active_version() {
	local owner="$1" resolved="$2" observed
	if [[ "$DRY" == 1 ]]; then
		if [[ "$resolved" == latest ]]; then
			printf '%s\n' "dry-run"
		else
			printf '%s\n' "$resolved"
		fi
		return 0
	fi
	observed="$(resolve_installed_package_version "$owner")" || {
		err "Could not resolve installed Kunai version from $owner-owned package metadata."
		return 1
	}
	if [[ "$resolved" != latest && "$observed" != "$resolved" ]]; then
		err "Installed Kunai version $observed does not match requested $resolved."
		return 1
	fi
	printf '%s\n' "$observed"
}

resolve_published_version() {
	if [[ "$DRY" == 1 ]]; then
		if [[ "$VERSION" != latest ]]; then
			normalize_requested_version "$VERSION" || {
				err "Invalid version: $VERSION (expected exact major.minor.patch)."
				exit 1
			}
		else
			printf '%s\n' "dry-run"
		fi
		return
	fi
	if [[ "$VERSION" != latest ]]; then
		normalize_requested_version "$VERSION" || {
			err "Invalid version: $VERSION (expected exact major.minor.patch)."
			exit 1
		}
		return
	fi
	local tag canonical
	tag="$(curl -fsSL \
		--connect-timeout "$DOWNLOAD_CONNECT_TIMEOUT" \
		--max-time 30 --retry 2 \
		-H "user-agent: kunai-installer" "$KUNAI_RELEASES_API" |
		sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' |
		head -1)"
	canonical="$(normalize_requested_version "$tag" 2>/dev/null)" || {
		if [[ -z "$tag" ]]; then
			err "Could not reach GitHub to find the newest version. Check the connection and run this again."
		else
			err "Could not resolve a stable latest release version from '$tag'."
		fi
		err "Try --version X.Y.Z or --method npm."
		exit 1
	}
	printf '%s\n' "$canonical"
}

is_truthy_env() {
	case "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" in
	1 | true | yes) return 0 ;;
	esac
	return 1
}

# One request for a release marker after a successful install: install.marker
# when nothing was installed before, update.marker when this replaced another
# version. GitHub's download counts for them are how installs are told apart
# from updates; Kunai receives nothing, and the request goes to the host that
# just served the binary. Best effort only: no retry, a short timeout, every
# failure ignored and silent. DO_NOT_TRACK, CI and KUNAI_NO_MARKER each turn it
# off. Arguments: download base, then the version that was active before (or
# empty), then the version just installed.
#
# Opt-in, like Kunai's usage ping: nothing is fetched unless config.json already
# says "analytics": "enabled" with the consent notice recorded, the same reading
# the app makes. A first install has no config, so it is never counted.
analytics_consented() {
	local cfg="$CONFIG_DIR/config.json"
	[[ -f "$cfg" ]] || return 1
	grep -Eq '"analytics"[[:space:]]*:[[:space:]]*"enabled"' "$cfg" || return 1
	grep -Eq '"analyticsNoticeShown"[[:space:]]*:[[:space:]]*(true|false)' "$cfg"
}

fetch_release_marker() {
	local base="$1" previous="$2" installed="$3" marker
	is_truthy_env "${DO_NOT_TRACK:-}" && return 0
	is_truthy_env "${CI:-}" && return 0
	is_truthy_env "${KUNAI_NO_MARKER:-}" && return 0
	analytics_consented || return 0
	if [[ -z "$previous" ]]; then
		marker="install.marker"
	elif [[ "$previous" != "$installed" ]]; then
		marker="update.marker"
	else
		# Reinstalling the active version is neither a new install nor an update.
		return 0
	fi
	have curl || return 0
	curl -fsSL --max-time 3 -o /dev/null "$base/$marker" >/dev/null 2>&1 || true
}

download_failed_hint() {
	local asset="$1"
	err "Download failed for $asset."
	err "Try: --method npm | --method bun | --method source"
	err "Or pin a version: --version X.Y.Z"
	err "Override mirror: KUNAI_DL_BASE=https://github.com/KitsuneKode/kunai/releases"
}

sha256_of() {
	local result
	if have sha256sum; then
		result="$(sha256sum <"$1")" || return 1
	else
		result="$(shasum -a 256 <"$1")" || return 1
	fi
	printf '%s\n' "${result%% *}"
}

is_retryable_http_status() {
	local status="$1"
	[[ "$status" == 408 || "$status" == 429 || "$status" -ge 500 ]]
}

# Render a byte count using integer arithmetic for the progress line.
human_bytes() {
	local bytes="$1" whole frac
	if [[ "$bytes" -ge 1048576 ]]; then
		whole=$((bytes / 1048576))
		frac=$(((bytes % 1048576) * 10 / 1048576))
		printf '%d.%d MiB' "$whole" "$frac"
	elif [[ "$bytes" -ge 1024 ]]; then
		whole=$((bytes / 1024))
		frac=$(((bytes % 1024) * 10 / 1024))
		printf '%d.%d KiB' "$whole" "$frac"
	else
		printf '%d B' "$bytes"
	fi
}

# Total size for the progress bar, or empty when the server will not say.
# A HEAD costs one fast round trip and buys the percentage; when it fails —
# a mirror that rejects HEAD, a proxy that strips Content-Length — progress
# still renders, just without a bar. Never fatal: this is decoration.
probe_content_length() {
	local url="$1" headers name value length=""
	headers="$(
		curl -sIL \
			--connect-timeout "$DOWNLOAD_CONNECT_TIMEOUT" \
			--max-time 15 \
			-A "kunai-installer" \
			"$url" 2>/dev/null | tr -d '\r'
	)" || return 0
	while read -r name value; do
		case "$name" in
		[Hh][Tt][Tt][Pp]/*) length="" ;;
		[Cc][Oo][Nn][Tt][Ee][Nn][Tt]-[Ll][Ee][Nn][Gg][Tt][Hh]:) length="$value" ;;
		esac
	done <<<"$headers"
	[[ "$length" =~ ^[0-9]+$ ]] && printf '%s' "$length"
}

# Wipe the progress line without leaving a frame behind, so the error that
# follows starts on a clean row.
clear_download_progress() {
	local columns
	columns="${COLUMNS:-0}"
	[[ "$columns" -lt 40 ]] && columns="$(tput cols 2>/dev/null || printf 80)"
	[[ "$columns" -lt 40 ]] && columns=80
	[[ "$columns" -gt 100 ]] && columns=100
	printf '\r%*s\r' "$columns" ""
}

# Sleep between progress frames.
#
# POSIX `sleep` takes an integer, and this script already refuses to trust a
# fractional one — the download retry path routes it through python3 with a
# whole-second fallback. Under `set -e` a `sleep 0.2` that errors would not just
# spin, it would abort the installer mid-download, so the capability is probed
# once and the fallback is a coarser frame rate rather than a failure.
PROGRESS_TICK=""
progress_tick() {
	if [[ -z "$PROGRESS_TICK" ]]; then
		if sleep 0.2 2>/dev/null; then
			PROGRESS_TICK="0.2"
			return 0
		fi
		PROGRESS_TICK="1"
	fi
	sleep "$PROGRESS_TICK" 2>/dev/null || sleep 1
}

# One \r-updated line: name, size, rate, elapsed, bar, percent.
#
#   kunai-linux-x64   85.9 MiB   10.5 MiB/s  00:08 [####################] 100%
#
# Only ever drawn to a terminal. Under `curl … | bash` stdin is the script, so
# stdout is still the tty and `-t 1` is the honest test; in CI it is a pipe and
# the caller falls back to the single quiet line rather than writing thousands
# of \r frames into a log.
render_download_progress() {
	local label="$1" got="$2" total="$3" seconds="$4"
	local rate=0 percent="" bar width filled i line mins secs columns
	local tick=" "
	if [ -n "${5:-}" ] && [ -z "${NO_MOTION:-}${KUNAI_REDUCED_MOTION:-}" ]; then
		case $(($5 % 4)) in
		0) tick="|" ;;
		1) tick="/" ;;
		2) tick="-" ;;
		3) tick="\\" ;;
		esac
	fi

	[[ "$seconds" -gt 0 ]] && rate=$((got / seconds))
	mins=$((seconds / 60))
	secs=$((seconds % 60))

	# Keep the count and percentage when the full line would wrap.
	local size
	size="$(human_bytes "$got")"
	line="$(printf '%s %-22.22s %9s %9s/s %02d:%02d' \
		"$tick" "$label" "$size" "$(human_bytes "$rate")" "$mins" "$secs")"

	if [[ -n "$total" && "$total" -gt 0 ]]; then
		percent=$((got * 100 / total))
		[[ "$percent" -gt 100 ]] && percent=100
		width=20
		filled=$((percent * width / 100))
		bar=""
		for ((i = 0; i < width; i++)); do
			if [[ "$i" -lt "$filled" ]]; then bar+="#"; else bar+="-"; fi
		done
		line+="$(printf ' [%s] %3d%%' "$bar" "$percent")"
	fi

	# Pad to clear a previously longer frame, then return to column 0. Truncating
	# at the real terminal width keeps a narrow window from wrapping, which would
	# leave every frame on its own line instead of overwriting in place.
	columns="${COLUMNS:-0}"
	[[ "$columns" -lt 40 ]] && columns="$(tput cols 2>/dev/null || printf 80)"
	[[ "$columns" -lt 40 ]] && columns=80
	[[ "$columns" -gt 100 ]] && columns=100
	if [ "${#line}" -gt "$columns" ] && [ -n "${percent:-}" ]; then
		line="$(printf '%s %s [%s] %3d%%' "$tick" "$size" "$bar" "$percent")"
	fi
	printf '\r%-*.*s' "$columns" "$columns" "$line"
}

# Bounded curl download with retries for transient HTTP errors.
# Uses --connect-timeout, remaining --max-time, --speed-time/--speed-limit, --max-filesize.
bounded_download() {
	local url="$1" dest="$2" max_bytes="$3" label="${4:-download}"
	local attempt=1 code curl_rc remaining started elapsed delay_ms
	local show_progress=0 frame=0 total_bytes="" status_file curl_pid progress_started got
	started="$(date +%s)"
	BOUNDED_DOWNLOAD_HTTP_STATUS=""

	# A progress line is for a payload on a terminal. Everywhere else — CI, a
	# pipe, the two tiny checksum manifests — keep the single quiet line the
	# installer has always printed.
	if [ -t 1 ] && [ "$max_bytes" -gt "$DOWNLOAD_PROGRESS_MIN_BYTES" ] &&
		[ "${TERM:-}" != dumb ] && [ "${INK_SCREEN_READER:-}" != true ]; then
		case "${KUNAI_PLAIN:-0}" in
		0 | off | false | no)
			show_progress=1
			total_bytes="$(probe_content_length "$url")"
			;;
		esac
	fi

	while [[ "$attempt" -le "$DOWNLOAD_MAX_ATTEMPTS" ]]; do
		elapsed=$(($(date +%s) - started))
		remaining=$((DOWNLOAD_TOTAL_SECONDS - elapsed))
		if [[ "$remaining" -le 0 ]]; then
			err "Download total deadline exceeded."
			return 1
		fi
		rm -f "$dest"
		code="000"
		curl_rc=0
		# Capture curl exit: --max-filesize (63) can leave a partial with HTTP 200
		# when Transfer-Encoding is chunked / Content-Length is absent.
		if [[ "$show_progress" == 1 ]]; then
			# curl runs in the background so this shell can watch the staging
			# file grow. Its status code goes to a file rather than a command
			# substitution, which would otherwise block until curl exited and
			# leave nothing to render meanwhile.
			status_file="$(mktemp)"
			curl -sS -L \
				--connect-timeout "$DOWNLOAD_CONNECT_TIMEOUT" \
				--max-time "$remaining" \
				--speed-time "$DOWNLOAD_SPEED_TIME" \
				--speed-limit "$DOWNLOAD_SPEED_LIMIT" \
				--max-filesize "$max_bytes" \
				-A "kunai-installer" \
				-o "$dest" \
				-w "%{http_code}" \
				"$url" >"$status_file" &
			curl_pid=$!
			progress_started="$(date +%s)"
			# `kill -0` is the liveness test; `wait` below is what reaps it and
			# yields the real exit status.
			while kill -0 "$curl_pid" 2>/dev/null; do
				got=0
				[[ -f "$dest" ]] && got="$(wc -c <"$dest" 2>/dev/null | tr -d ' ')"
				render_download_progress "$label" "${got:-0}" "$total_bytes" \
					"$(($(date +%s) - progress_started))" "$frame"
				frame=$((frame + 1))
				progress_tick
			done
			curl_rc=0
			wait "$curl_pid" || curl_rc=$?
			code="$(cat "$status_file" 2>/dev/null || true)"
			rm -f "$status_file"
			[[ -n "$code" ]] || code="000"
			# Only a download that actually finished earns a final frame. An
			# error response has a body and a Content-Length of its own, so
			# drawing one anyway rendered a full bar for a failed transfer --
			# a 503 whose four-byte body filled the width and printed 100%
			# immediately above "Download failed". Clear the line instead and
			# let the error speak.
			if [[ "$curl_rc" -eq 0 && "$code" =~ ^2[0-9][0-9]$ ]]; then
				got=0
				[[ -f "$dest" ]] && got="$(wc -c <"$dest" 2>/dev/null | tr -d ' ')"
				render_download_progress "$label" "${got:-0}" "$total_bytes" \
					"$(($(date +%s) - progress_started))"
				printf '\n'
			else
				clear_download_progress
			fi
		else
			code="$(
				curl -sS -L \
					--connect-timeout "$DOWNLOAD_CONNECT_TIMEOUT" \
					--max-time "$remaining" \
					--speed-time "$DOWNLOAD_SPEED_TIME" \
					--speed-limit "$DOWNLOAD_SPEED_LIMIT" \
					--max-filesize "$max_bytes" \
					-A "kunai-installer" \
					-o "$dest" \
					-w "%{http_code}" \
					"$url"
			)" || curl_rc=$?
		fi
		BOUNDED_DOWNLOAD_HTTP_STATUS="$code"
		if [[ "$curl_rc" -ne 0 ]]; then
			rm -f "$dest"
			if [[ "$attempt" -ge "$DOWNLOAD_MAX_ATTEMPTS" ]]; then
				err "Download failed for $label (network, stall, size limit, or timeout)."
				return 1
			fi
			delay_ms=$((DOWNLOAD_RETRY_BASE_MS * attempt))
			info "Retrying $label (attempt $((attempt + 1))/$DOWNLOAD_MAX_ATTEMPTS) after curl exit $curl_rc..."
			if have python3; then
				python3 -c "import time; time.sleep(${delay_ms}/1000.0)" 2>/dev/null || sleep 1
			else
				sleep 1
			fi
			attempt=$((attempt + 1))
			continue
		fi
		# curl exited 0 — trust HTTP status + non-empty body.
		if [[ "$code" =~ ^2[0-9][0-9]$ ]]; then
			if [[ -s "$dest" ]]; then
				return 0
			fi
			err "Downloaded asset $label is empty; the release is incomplete."
			rm -f "$dest"
			return 1
		fi
		# file:// and some local transports report http_code 000 on success.
		if [[ "$code" == "000" && -s "$dest" ]]; then
			return 0
		fi
		if [[ "$code" == "000" ]]; then
			# Transport / stall / size / timeout — retry if attempts remain.
			if [[ "$attempt" -ge "$DOWNLOAD_MAX_ATTEMPTS" ]]; then
				err "Download failed for $label (network, stall, size limit, or timeout)."
				rm -f "$dest"
				return 1
			fi
		elif is_retryable_http_status "$code"; then
			if [[ "$attempt" -ge "$DOWNLOAD_MAX_ATTEMPTS" ]]; then
				err "Download failed for $label with HTTP $code after $attempt attempts."
				rm -f "$dest"
				return 1
			fi
		else
			err "Download failed for $label with HTTP $code."
			rm -f "$dest"
			return 1
		fi
		delay_ms=$((DOWNLOAD_RETRY_BASE_MS * attempt))
		info "Retrying $label (attempt $((attempt + 1))/$DOWNLOAD_MAX_ATTEMPTS) after HTTP ${code:-error}..."
		# Portable sleep for fractional seconds when possible.
		if have python3; then
			python3 -c "import time; time.sleep(${delay_ms}/1000.0)" 2>/dev/null || sleep 1
		else
			sleep 1
		fi
		attempt=$((attempt + 1))
	done
	rm -f "$dest"
	return 1
}

# True when <candidate> can verify raw Ed25519 (`pkeyutl -rawin`, OpenSSL 3+).
# Match an option line, not any mention: LibreSSL rejects "-rawin" by name.
openssl_has_rawin() {
	local help
	[[ -x "$1" ]] || return 1
	help="$("$1" pkeyutl -help 2>&1 || true)"
	printf '%s\n' "$help" | grep -E '^[[:space:]]*-rawin([[:space:]]|$)' >/dev/null
}

# Print the first OpenSSL 3. The PATH winner is not enough: macOS ships
# LibreSSL as /usr/bin/openssl, and Homebrew installs OpenSSL 3 keg-only. The
# same probe runs on every platform. Bare `brew --prefix` is local; naming a
# formula can make brew fetch its API index over the network.
find_openssl3() {
	local candidate prefix
	while IFS= read -r candidate; do
		if openssl_has_rawin "$candidate"; then
			printf '%s\n' "$candidate"
			return 0
		fi
	done < <(type -aP openssl 2>/dev/null || true)
	prefix=""
	if command -v brew >/dev/null 2>&1; then
		prefix="$(HOMEBREW_NO_AUTO_UPDATE=1 brew --prefix 2>/dev/null || true)"
	fi
	for candidate in ${prefix:+"$prefix/opt/openssl@3/bin/openssl"} \
		/opt/homebrew/opt/openssl@3/bin/openssl /usr/local/opt/openssl@3/bin/openssl; do
		if openssl_has_rawin "$candidate"; then
			printf '%s\n' "$candidate"
			return 0
		fi
	done
	return 1
}

# The same Ed25519 check in plain Perl, for a computer without OpenSSL 3. macOS
# ships LibreSSL, which cannot do it, and Perl with these modules. Verifying uses
# only public data, so timing gives nothing away. Follows RFC 8032 section 5.1.7:
# S must be below the group order, and [S]B - [h]A must encode to exactly R.
# Arguments: base64 SPKI key, signature file, statement file. Exit 0 = valid.
# Keep in step with Test-Ed25519Signature in install.ps1.
# shellcheck disable=SC2016
readonly ED25519_VERIFY_PL='
use strict; use warnings;
use Math::BigInt; use Digest::SHA qw(sha512); use MIME::Base64;
sub num { Math::BigInt->new($_[0]) }
sub slurp { open(my $f, "<:raw", $_[0]) or exit 1; local $/; my $b = <$f>; defined $b ? $b : "" }
sub from_le { num("0x" . unpack("H*", scalar reverse $_[0])) }
my $p = num(2)->bpow(255)->bsub(19);
my $l = num("7237005577332262213973186563042994240857116359379907606001950938285454250989");
my $d = num("37095705934669439343138083508754565189542113879843219016388785533085940283555");
my $der = decode_base64($ARGV[0]);
my ($sig, $msg) = (slurp($ARGV[1]), slurp($ARGV[2]));
exit 1 unless length($der) == 44 && length($sig) == 64;
my $key = substr($der, -32);
my ($r, $s) = (substr($sig, 0, 32), from_le(substr($sig, 32)));
exit 1 if $s->bcmp($l) >= 0;
sub mul { $_[0]->copy->bmul($_[1])->bmod($p) }
sub add { $_[0]->copy->badd($_[1])->bmod($p) }
sub sub_ { $_[0]->copy->bsub($_[1])->bmod($p) }
sub point_add {
  my ($q, $o) = @_;
  my $a = mul(sub_($q->[1], $q->[0]), sub_($o->[1], $o->[0]));
  my $b = mul(add($q->[1], $q->[0]), add($o->[1], $o->[0]));
  my $c = mul(mul($q->[3], $o->[3]), $d); $c = add($c, $c);
  my $e = mul($q->[2], $o->[2]); $e = add($e, $e);
  my ($f, $g, $h, $i) = (sub_($b, $a), sub_($e, $c), add($e, $c), add($b, $a));
  [mul($f, $g), mul($h, $i), mul($g, $h), mul($f, $i)];
}
sub point { my ($x, $y) = @_; [$x, $y, num(1), mul($x, $y)] }
my $odd = ord(substr($key, 31)) >> 7;
my $y = from_le(substr($key, 0, 31) . chr(ord(substr($key, 31)) & 127));
exit 1 if $y->bcmp($p) >= 0;
my $yy = mul($y, $y);
my $xx = mul(sub_($yy, num(1)), add(mul($d, $yy), num(1))->bmodpow($p->copy->bsub(2), $p));
# In a list, bdiv also returns the remainder.
my ($root, $turn) = (scalar $p->copy->badd(3)->bdiv(8), scalar $p->copy->bsub(1)->bdiv(4));
my $x = $xx->copy->bmodpow($root, $p);
$x = mul($x, num(2)->bmodpow($turn, $p)) if mul($x, $x)->bcmp($xx);
exit 1 if mul($x, $x)->bcmp($xx) || ($x->is_zero && $odd);
$x = sub_($p, $x) if ($x->is_odd ? 1 : 0) != $odd;
my $base = point(num("15112221349535400772501151409588531511454012693041857206046113283949847762202"),
  num("46316835694926478169428394003475163141307993866256225615783033603165251855960"));
my $minus_a = point(sub_($p, $x), $y);
my @table = (undef, $base, $minus_a, point_add($base, $minus_a));
my $h = from_le(sha512($r . $key . $msg))->bmod($l);
my ($sb, $hb) = map { my $b = substr($_->as_bin, 2); ("0" x (256 - length $b)) . $b } ($s, $h);
my $sum = [num(0), num(1), num(1), num(0)];
for my $bit (0 .. 255) {
  $sum = point_add($sum, $sum);
  my $pick = substr($sb, $bit, 1) + 2 * substr($hb, $bit, 1);
  $sum = point_add($sum, $table[$pick]) if $pick;
}
my $inverse = $sum->[2]->copy->bmodpow($p->copy->bsub(2), $p);
my ($rx, $ry) = (mul($sum->[0], $inverse), mul($sum->[1], $inverse));
$ry->badd(num(2)->bpow(255)) if $rx->is_odd;
my $hex = substr($ry->as_hex, 2);
exit(reverse(pack("H*", ("0" x (64 - length $hex)) . $hex)) eq $r ? 0 : 1);
'

perl_can_verify() {
	command -v perl >/dev/null 2>&1 &&
		LC_ALL=C perl -MMath::BigInt -MDigest::SHA -MMIME::Base64 -e 1 >/dev/null 2>&1
}

manifest_signature_is_valid() {
	local verifier="$1" manifest="$2"
	if [[ "$verifier" == "perl" ]]; then
		LC_ALL=C perl -e "$ED25519_VERIFY_PL" "$RELEASE_PUBLIC_KEY" "$manifest.sig" "$manifest.statement" >/dev/null 2>&1
		return
	fi
	printf '%s\n' '-----BEGIN PUBLIC KEY-----' "$RELEASE_PUBLIC_KEY" '-----END PUBLIC KEY-----' >"$manifest.pem"
	"$verifier" pkeyutl -verify -pubin -inkey "$manifest.pem" -rawin -in "$manifest.statement" -sigfile "$manifest.sig" >/dev/null 2>&1
}

# Verify <manifest> against <url>.sig for release <version>. The signature
# covers a statement rebuilt here, never parsed from the download, so a signed
# manifest from another release or for the other manifest does not verify.
# Keep in step with releaseManifestStatement in
# apps/cli/src/services/update/checksum-signature.ts (format: RELEASING.md).
verify_manifest_signature() {
	local url="$1" manifest="$2" name="$3" version="$4" verifier digest
	[[ -n "$RELEASE_PUBLIC_KEY" ]] || return 0
	if ! verifier="$(find_openssl3)"; then
		if ! perl_can_verify; then
			err "Kunai needs OpenSSL 3 or Perl to check that the download is genuine. Install one of them and run this again."
			return 1
		fi
		verifier="perl"
	fi
	bounded_download "$url.sig" "$manifest.sig" 64 "checksum signature" || return 1
	digest="$(sha256_of "$manifest")"
	printf 'kunai-release-manifest v1\nversion: %s\nfile: %s\nsha256: %s\n' \
		"$version" "$name" "$digest" >"$manifest.statement"
	if ! manifest_signature_is_valid "$verifier" "$manifest"; then
		err "Checksum signature verification failed: $name is not signed for v$version."
		return 1
	fi
}

checksum_for_asset() {
	local manifest="$1" asset="$2" hash name extra digest=""
	while read -r hash name extra || [[ -n "$hash" ]]; do
		[[ "$name" == "$asset" ]] || continue
		[[ -z "$digest" && -z "$extra" && "$hash" =~ ^[0-9A-Fa-f]{64}$ ]] || return 1
		digest="$hash"
	done <"$manifest"
	[[ -n "$digest" ]] || return 1
	printf '%s\n' "$digest" | tr '[:upper:]' '[:lower:]'
}

sum_tar_bytes() {
	local byte sum=0
	local -a bytes
	while read -r -a bytes; do
		# bash 3.2 (macOS /bin/bash) with `set -u` treats an empty array
		# expansion as unbound: a blank line from od would abort the install.
		for byte in ${bytes[@]+"${bytes[@]}"}; do
			sum=$((sum + byte))
		done
	done
	printf '%s\n' "$sum"
}

# extract_release_tar <archive> <tar-scratch> <member> <output> <gzip|zstd>
extract_release_tar() {
	local archive="$1" tar_path="$2" expected="$3" output="$4" decompressor="$5"
	local tar_budget read_blocks decompress_status dd_status tar_size name prefix type size_field size
	local checksum_field stored_checksum header_sum checksum_sum actual_checksum expected_tar_size padding
	local -a pipeline_status

	require "$decompressor"
	require "$ARCHIVE_TAR_COMMAND"
	require od

	tar_budget=$((512 + ((EXTRACTED_BINARY_MAX_BYTES + 511) / 512) * 512 + 1024))
	# macOS /usr/bin/head does not provide GNU `head -c`. Read one 512-byte
	# block beyond the budget with dd instead; fullblock is required because
	# count otherwise measures short pipe reads rather than complete blocks.
	# Tar streams are block-aligned, so an oversized container crosses the bound.
	read_blocks=$(((tar_budget + 512) / 512))
	set +o pipefail
	"$decompressor" -dc "$archive" 2>/dev/null | dd of="$tar_path" bs=512 count="$read_blocks" iflag=fullblock 2>/dev/null
	pipeline_status=("${PIPESTATUS[@]}")
	decompress_status="${pipeline_status[0]}"
	dd_status="${pipeline_status[1]}"
	set -o pipefail
	tar_size="$(wc -c <"$tar_path" | tr -d ' ')"
	if [[ "$tar_size" -gt "$tar_budget" ]]; then
		err "Archive decompressed size exceeds the $tar_budget byte budget."
		return 1
	fi
	if [[ "$decompress_status" -ne 0 || "$dd_status" -ne 0 ]]; then
		err "Archive decompression failed ($decompressor status $decompress_status, bounded reader status $dd_status)."
		return 1
	fi
	if [[ "$tar_size" -lt 1536 || $((tar_size % 512)) -ne 0 ]]; then
		err "Archive is not a valid one-member tar container."
		return 1
	fi

	name="$(dd if="$tar_path" bs=1 count=100 2>/dev/null | tr -d '\000')"
	prefix="$(dd if="$tar_path" bs=1 skip=345 count=155 2>/dev/null | tr -d '\000')"
	type="$(od -An -tu1 -j 156 -N 1 "$tar_path" | tr -d '[:space:]')"
	if [[ -n "$prefix" || "$name" == /* || "$name" == *"/"* || "$name" == *"\\"* || "$name" == . || "$name" == .. ]]; then
		err "Archive contains an unsafe traversal or absolute-path entry."
		return 1
	fi
	if [[ "$name" != "$expected" ]]; then
		err "Archive contains unexpected entry '$name'; expected '$expected'."
		return 1
	fi
	if [[ "$type" != 0 && "$type" != 48 ]]; then
		err "Archive entry must be a regular file; links are forbidden."
		return 1
	fi

	size_field="$(dd if="$tar_path" bs=1 skip=124 count=12 2>/dev/null | tr -d '\000 ')"
	if [[ -z "$size_field" || "$size_field" == *[!0-7]* ]]; then
		err "Archive has an invalid tar entry size."
		return 1
	fi
	size=$((8#$size_field))
	if [[ "$size" -le 0 || "$size" -gt "$EXTRACTED_BINARY_MAX_BYTES" ]]; then
		err "Extracted binary size $size exceeds the $EXTRACTED_BINARY_MAX_BYTES byte budget."
		return 1
	fi

	checksum_field="$(dd if="$tar_path" bs=1 skip=148 count=8 2>/dev/null | tr -d '\000 ')"
	if [[ -z "$checksum_field" || "$checksum_field" == *[!0-7]* ]]; then
		err "Archive has an invalid tar header checksum."
		return 1
	fi
	stored_checksum=$((8#$checksum_field))
	header_sum="$(od -An -v -tu1 -N 512 "$tar_path" | sum_tar_bytes)" || return 1
	checksum_sum="$(od -An -v -tu1 -j 148 -N 8 "$tar_path" | sum_tar_bytes)" || return 1
	actual_checksum=$((header_sum - checksum_sum + 256))
	if [[ "$stored_checksum" -ne "$actual_checksum" ]]; then
		err "Archive has an invalid tar header checksum."
		return 1
	fi

	expected_tar_size=$((512 + ((size + 511) / 512) * 512 + 1024))
	if [[ "$tar_size" -ne "$expected_tar_size" ]]; then
		err "Release archive must contain exactly one regular file."
		return 1
	fi
	padding="$(od -An -v -tu1 -j "$((512 + size))" "$tar_path")" || return 1
	if [[ "$padding" == *[1-9]* ]]; then
		err "Archive contains non-zero padding, extra entries, or trailing data."
		return 1
	fi
	if ! "$ARCHIVE_TAR_COMMAND" -xOf "$tar_path" "$expected" >"$output" 2>/dev/null; then
		err "Could not extract the verified archive member."
		return 1
	fi
	if [[ "$(wc -c <"$output" | tr -d ' ')" -ne "$size" ]]; then
		err "Extracted binary size does not match the tar header."
		return 1
	fi
}

write_manifest() {
	local method="$1" version="$2" launcher="$3" versionpath="${4:-}" target="${5:-}" sha256="${6:-}"
	local previous="${7:-}" artifact_name="${8:-}" artifact_size="${9:-}"
	local artifact_source_url="${10:-}" archive_name="${11:-}" archive_sha256="${12:-}"
	local archive_size="${13:-}" archive_source_url="${14:-}"
	local now installed_at managed_json tmp manifest_path
	if [[ "$DRY" == 1 ]]; then
		info "[dry-run] would write schema-2 manifest ($method) to $CONFIG_DIR/install.json"
		return
	fi
	mkdir -p "$CONFIG_DIR" || return 1
	manifest_path="$CONFIG_DIR/install.json"
	now="$(iso_now)"
	installed_at="$now"
	if [[ -f "$manifest_path" ]]; then
		installed_at="$(
			sed -n 's/.*"installedAt"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$manifest_path" | head -1
		)"
		[[ -n "$installed_at" ]] || installed_at="$now"
	fi

	if [[ "$method" == "binary" ]]; then
		managed_json="$(printf '[\n    "%s",\n    "%s"\n  ]' "$(json_escape "$DATA_DIR")" "$(json_escape "$CACHE_DIR")")"
	else
		managed_json='[]'
	fi

	tmp="${manifest_path}.tmp-$$"
	{
		printf '{\n'
		printf '  "schemaVersion": 2,\n'
		printf '  "method": "%s",\n' "$(json_escape "$method")"
		printf '  "activeVersion": "%s",\n' "$(json_escape "$version")"
		printf '  "preferredChannel": "stable",\n'
		printf '  "launcherPath": "%s",\n' "$(json_escape "$launcher")"
		if [[ -n "$versionpath" ]]; then
			printf '  "versionedPath": "%s",\n' "$(json_escape "$versionpath")"
		fi
		if [[ -n "$previous" ]]; then
			printf '  "previousVersion": "%s",\n' "$(json_escape "$previous")"
		fi
		printf '  "managedPaths": %s,\n' "$managed_json"
		if [[ -n "$target" ]]; then
			printf '  "target": "%s",\n' "$(json_escape "$target")"
		fi
		if [[ -n "$sha256" ]]; then
			printf '  "artifactSha256": "%s",\n' "$(json_escape "$sha256")"
		fi
		if [[ -n "$artifact_name" ]]; then
			printf '  "artifactName": "%s",\n' "$(json_escape "$artifact_name")"
		fi
		if [[ -n "$artifact_size" ]]; then
			printf '  "artifactSizeBytes": %s,\n' "$artifact_size"
		fi
		if [[ -n "$artifact_source_url" ]]; then
			printf '  "artifactSourceUrl": "%s",\n' "$(json_escape "$artifact_source_url")"
		fi
		if [[ -n "$archive_name" ]]; then
			printf '  "archiveName": "%s",\n' "$(json_escape "$archive_name")"
			printf '  "archiveSha256": "%s",\n' "$(json_escape "$archive_sha256")"
			printf '  "archiveSizeBytes": %s,\n' "$archive_size"
			printf '  "archiveSourceUrl": "%s",\n' "$(json_escape "$archive_source_url")"
		fi
		printf '  "downloadBaseUrl": "%s",\n' "$(json_escape "$KUNAI_DL_BASE")"
		printf '  "installedAt": "%s",\n' "$(json_escape "$installed_at")"
		printf '  "updatedAt": "%s"\n' "$(json_escape "$now")"
		printf '}\n'
	} >"$tmp" || {
		rm -f "$tmp"
		return 1
	}
	if ! mv -f "$tmp" "$manifest_path"; then
		rm -f "$tmp"
		return 1
	fi
}

write_version_metadata() {
	local version="$1" target="$2" artifact="$3" sha256="$4" size="$5" source_url="$6" path="$7"
	local archive_name="${8:-}" archive_sha256="${9:-}" archive_size="${10:-}" archive_source_url="${11:-}"
	local tmp
	tmp="${path}.tmp-$$"
	{
		printf '{\n'
		printf '  "schemaVersion": 1,\n'
		printf '  "version": "%s",\n' "$(json_escape "$version")"
		printf '  "target": "%s",\n' "$(json_escape "$target")"
		printf '  "artifactName": "%s",\n' "$(json_escape "$artifact")"
		printf '  "artifactSha256": "%s",\n' "$(json_escape "$sha256")"
		printf '  "sizeBytes": %s,\n' "$size"
		printf '  "sourceUrl": "%s",\n' "$(json_escape "$source_url")"
		if [[ -n "$archive_name" ]]; then
			printf '  "archiveName": "%s",\n' "$(json_escape "$archive_name")"
			printf '  "archiveSha256": "%s",\n' "$(json_escape "$archive_sha256")"
			printf '  "archiveSizeBytes": %s,\n' "$archive_size"
			printf '  "archiveSourceUrl": "%s",\n' "$(json_escape "$archive_source_url")"
		fi
		printf '  "verification": "release-checksum",\n'
		printf '  "installedAt": "%s"\n' "$(iso_now)"
		printf '}\n'
	} >"$tmp"
	mv -f "$tmp" "$path"
}

read_lifecycle_lock() {
	local raw="$1" process_start_raw
	LIFECYCLE_READ_SCHEMA="$(printf '%s\n' "$raw" | sed -n 's/.*"schemaVersion"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -1)"
	LIFECYCLE_READ_SCOPE="$(printf '%s\n' "$raw" | sed -n 's/.*"scope"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
	LIFECYCLE_READ_PID="$(printf '%s\n' "$raw" | sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -1)"
	LIFECYCLE_READ_VERSION="$(printf '%s\n' "$raw" | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
	LIFECYCLE_READ_EXEC_PATH="$(printf '%s\n' "$raw" | sed -n 's/.*"execPath"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
	LIFECYCLE_READ_OWNER="$(printf '%s\n' "$raw" | sed -n 's/.*"ownerId"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
	LIFECYCLE_READ_ACQUIRED_AT="$(printf '%s\n' "$raw" | sed -n 's/.*"acquiredAt"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
	LIFECYCLE_READ_HOSTNAME="$(printf '%s\n' "$raw" | sed -n 's/.*"hostname"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1 | tr '[:upper:]' '[:lower:]')"
	LIFECYCLE_READ_PROCESS_START="$(printf '%s\n' "$raw" | sed -n 's/.*"processStartId"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
	process_start_raw="$(printf '%s\n' "$raw" | sed -n 's/.*"processStartId"[[:space:]]*:[[:space:]]*\([^,}]*\).*/\1/p' | head -1)"
	[[ "$LIFECYCLE_READ_PID" =~ ^[1-9][0-9]*$ ]] || return 2
	if [[ -z "$LIFECYCLE_READ_SCHEMA$LIFECYCLE_READ_SCOPE$LIFECYCLE_READ_HOSTNAME$process_start_raw" ]]; then
		LIFECYCLE_READ_MODERN=0
		return 0
	fi
	LIFECYCLE_READ_MODERN=1
	[[ "$LIFECYCLE_READ_SCHEMA" == 1 && "$LIFECYCLE_READ_SCOPE" == lifecycle ]] || return 2
	[[ "$LIFECYCLE_READ_VERSION" == 0.0.0 ]] || return 2
	[[ -n "$LIFECYCLE_READ_EXEC_PATH" && -n "$LIFECYCLE_READ_OWNER" ]] || return 2
	[[ "$LIFECYCLE_READ_ACQUIRED_AT" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z$ ]] || return 2
	[[ -n "$LIFECYCLE_READ_HOSTNAME" ]] || return 2
	[[ "$process_start_raw" == null || -n "$LIFECYCLE_READ_PROCESS_START" ]] || return 2
}

lifecycle_lock_blocks() {
	local lock_path="$1" raw reread status local_hostname current_start
	raw="$(cat "$lock_path" 2>/dev/null || true)"
	if read_lifecycle_lock "$raw"; then
		status=0
	else
		status=$?
	fi
	if ((status == 2)); then
		activation_lock_sleep 250
		reread="$(cat "$lock_path" 2>/dev/null || true)"
		[[ "$reread" == "$raw" ]] || return 0
		if ! read_lifecycle_lock "$reread"; then
			return 1
		fi
	fi
	if [[ "$LIFECYCLE_READ_MODERN" == 1 ]]; then
		local_hostname="$(activation_lock_hostname)"
		[[ "$LIFECYCLE_READ_HOSTNAME" == "$local_hostname" ]] || return 0
		if kill -0 "$LIFECYCLE_READ_PID" 2>/dev/null || ps -p "$LIFECYCLE_READ_PID" >/dev/null 2>&1; then
			if [[ -n "$LIFECYCLE_READ_PROCESS_START" ]]; then
				current_start="$(activation_lock_process_start_id "$LIFECYCLE_READ_PID")"
				[[ -n "$current_start" && "$current_start" != "$LIFECYCLE_READ_PROCESS_START" ]] && return 1
			fi
			return 0
		fi
		return 1
	fi
	if kill -0 "$LIFECYCLE_READ_PID" 2>/dev/null || ps -p "$LIFECYCLE_READ_PID" >/dev/null 2>&1; then
		return 0
	fi
	return 1
}

acquire_version_lock() {
	local version="$1" lock_path="$2"
	local lifecycle_path lifecycle_guard_path lifecycle_candidate holder
	mkdir -p "$(dirname "$lock_path")"
	lifecycle_path="$(dirname "$lock_path")/lifecycle.lock"
	lifecycle_guard_path="${DATA_DIR}.lifecycle.lock"
	for lifecycle_candidate in "$lifecycle_guard_path" "$lifecycle_path"; do
		if [[ -f "$lifecycle_candidate" ]]; then
			if lifecycle_lock_blocks "$lifecycle_candidate"; then
				holder="$LIFECYCLE_READ_PID"
				err "Install lifecycle lock held by pid $holder; uninstall is in progress"
				return 1
			fi
		fi
	done
	if [[ -f "$lock_path" ]]; then
		holder="$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\([0-9]*\).*/\1/p' "$lock_path" | head -1)"
		if [[ -n "$holder" ]] && kill -0 "$holder" 2>/dev/null; then
			err "Install lock held by pid $holder for version $version"
			return 1
		fi
		rm -f "$lock_path"
	fi
	cat >"$lock_path" <<JSON
{"pid":$$,"version":"$(json_escape "$version")","execPath":"install.sh","acquiredAt":"$(iso_now)"}
JSON
	# Close the race with lifecycle acquisition. If uninstall won after the
	# first check, relinquish our version lock before any download or mutation.
	for lifecycle_candidate in "$lifecycle_guard_path" "$lifecycle_path"; do
		if [[ -f "$lifecycle_candidate" ]]; then
			if lifecycle_lock_blocks "$lifecycle_candidate"; then
				holder="$LIFECYCLE_READ_PID"
				release_version_lock "$lock_path"
				err "Install lifecycle lock held by pid $holder; uninstall is in progress"
				return 1
			fi
		fi
	done
}

release_version_lock() {
	local lock_path="$1"
	[[ -f "$lock_path" ]] || return 0
	local holder
	holder="$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\([0-9]*\).*/\1/p' "$lock_path" | head -1)"
	if [[ "$holder" == "$$" ]]; then
		rm -f "$lock_path"
	fi
}

activation_lock_sleep() {
	local milliseconds="$1" seconds
	printf -v seconds '%d.%03d' "$((milliseconds / 1000))" "$((milliseconds % 1000))"
	sleep "$seconds"
}

activation_lock_now_ms() {
	local value seconds
	value="$(date +%s%3N 2>/dev/null || true)"
	if [[ "$value" =~ ^[0-9]+$ ]]; then
		printf '%s' "$value"
		return
	fi
	if have perl; then
		perl -MTime::HiRes=time -e 'printf "%.0f", time() * 1000'
		return
	fi
	seconds="$(date +%s)"
	printf '%s000' "$seconds"
}

activation_lock_poll_until() {
	local deadline="$1" now remaining delay
	now="$(activation_lock_now_ms)"
	remaining=$((deadline - now))
	((remaining > 0)) || return 1
	delay="$ACTIVATION_LOCK_POLL_MS"
	((delay <= remaining)) || delay="$remaining"
	((delay > 0)) || delay=1
	activation_lock_sleep "$delay"
}

activation_lock_hostname() {
	local value
	value="$(hostname 2>/dev/null || uname -n 2>/dev/null || true)"
	printf '%s' "$value" | tr '[:upper:]' '[:lower:]' | sed 's/^[[:space:]]*//; s/[[:space:]]*$//; s/[[:space:]][[:space:]]*/ /g'
}

activation_lock_process_start_id() {
	local pid="$1" raw rest value
	if [[ -r "/proc/$pid/stat" ]]; then
		raw="$(cat "/proc/$pid/stat" 2>/dev/null || true)"
		if [[ "$raw" == *") "* ]]; then
			rest="${raw##*) }"
			# Fields after comm begin with field 3; starttime is field 22.
			# shellcheck disable=SC2086
			set -- $rest
			value="${20:-}"
			[[ -n "$value" ]] && printf 'linux-proc:%s' "$value"
		fi
		return
	fi
	if [[ "$HOST_OS" == darwin ]]; then
		value="$(ps -o lstart= -p "$pid" 2>/dev/null | sed 's/^[[:space:]]*//; s/[[:space:]]*$//; s/[[:space:]][[:space:]]*/ /g' || true)"
		[[ -n "$value" ]] && printf 'darwin-ps:%s' "$value"
	fi
}

read_activation_lock() {
	local raw="$1" process_start_raw
	ACTIVATION_READ_SCHEMA="$(printf '%s\n' "$raw" | sed -n 's/.*"schemaVersion"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -1)"
	ACTIVATION_READ_SCOPE="$(printf '%s\n' "$raw" | sed -n 's/.*"scope"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
	ACTIVATION_READ_PID="$(printf '%s\n' "$raw" | sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -1)"
	ACTIVATION_READ_VERSION="$(printf '%s\n' "$raw" | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
	ACTIVATION_READ_EXEC_PATH="$(printf '%s\n' "$raw" | sed -n 's/.*"execPath"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
	ACTIVATION_READ_OWNER="$(printf '%s\n' "$raw" | sed -n 's/.*"ownerId"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
	ACTIVATION_READ_ACQUIRED_AT="$(printf '%s\n' "$raw" | sed -n 's/.*"acquiredAt"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
	ACTIVATION_READ_HOSTNAME="$(printf '%s\n' "$raw" | sed -n 's/.*"hostname"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1 | tr '[:upper:]' '[:lower:]')"
	ACTIVATION_READ_PROCESS_START="$(printf '%s\n' "$raw" | sed -n 's/.*"processStartId"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
	process_start_raw="$(printf '%s\n' "$raw" | sed -n 's/.*"processStartId"[[:space:]]*:[[:space:]]*\([^,}]*\).*/\1/p' | head -1)"

	[[ "$ACTIVATION_READ_SCHEMA" == 1 ]] || return 1
	[[ "$ACTIVATION_READ_SCOPE" == activation ]] || return 1
	[[ "$ACTIVATION_READ_PID" =~ ^[1-9][0-9]*$ ]] || return 1
	parse_canonical_version "$ACTIVATION_READ_VERSION" >/dev/null 2>&1 || return 1
	[[ -n "$ACTIVATION_READ_EXEC_PATH" && -n "$ACTIVATION_READ_OWNER" ]] || return 1
	[[ "$ACTIVATION_READ_ACQUIRED_AT" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z$ ]] || return 1
	[[ -n "$ACTIVATION_READ_HOSTNAME" ]] || return 1
	[[ "$process_start_raw" == null || -n "$ACTIVATION_READ_PROCESS_START" ]] || return 1
}

activation_lock_owner_is_stale() {
	local local_hostname current_start
	local_hostname="$(activation_lock_hostname)"
	# A foreign-host PID has no meaning locally. Preserve it until the bounded
	# acquisition timeout instead of reclaiming a possibly-live remote owner.
	[[ "$ACTIVATION_READ_HOSTNAME" == "$local_hostname" ]] || return 1
	if kill -0 "$ACTIVATION_READ_PID" 2>/dev/null || ps -p "$ACTIVATION_READ_PID" >/dev/null 2>&1; then
		if [[ -n "$ACTIVATION_READ_PROCESS_START" ]]; then
			current_start="$(activation_lock_process_start_id "$ACTIVATION_READ_PID")"
			[[ -n "$current_start" && "$current_start" != "$ACTIVATION_READ_PROCESS_START" ]] && return 0
		fi
		return 1
	fi
	return 0
}

activation_reclaim_temp_is_stale() {
	local temp_path="$1" raw modified now
	raw="$(cat "$temp_path" 2>/dev/null || true)"
	if read_activation_lock "$raw"; then
		activation_lock_owner_is_stale
		return
	fi
	# Invalid partial writes have no usable owner identity. Give an active writer
	# at least the corrupt grace before treating the uniquely named temp as
	# abandoned. Preserve it when this platform cannot report modification time.
	modified="$(stat -c %Y "$temp_path" 2>/dev/null || stat -f %m "$temp_path" 2>/dev/null || true)"
	[[ "$modified" =~ ^[0-9]+$ ]] || return 1
	now="$(date +%s)"
	((now * 1000 - modified * 1000 >= ACTIVATION_LOCK_CORRUPT_GRACE_MS))
}

first_activation_reclaim_claim() {
	local lock_path="$1" claim temp raw
	# Temp publications are never election claims. Clean both the current
	# out-of-namespace form and the legacy in-prefix form whose crash residue
	# otherwise blocked every future activation.
	for temp in "${lock_path}.reclaim-tmp."* "${lock_path}.reclaim."*.tmp.*; do
		[[ -f "$temp" ]] || continue
		activation_reclaim_temp_is_stale "$temp" && rm -f "$temp"
	done
	for claim in "${lock_path}.reclaim."*; do
		[[ -f "$claim" ]] || continue
		raw="$(cat "$claim" 2>/dev/null || true)"
		if read_activation_lock "$raw" && activation_lock_owner_is_stale; then
			# Claim names contain a random owner token and are never reused.
			rm -f "$claim"
			continue
		fi
		printf '%s\n' "$claim"
	done | sort | head -1
}

create_activation_reclaim_claim() {
	local lock_path="$1" owner_id="$2" record="$3" claim_path temp_path
	claim_path="${lock_path}.reclaim.${owner_id}"
	temp_path="${lock_path}.reclaim-tmp.${owner_id}.$$.$RANDOM"
	(
		umask 077
		printf '%s\n' "$record" >"$temp_path"
	) || return 1
	if ! mv "$temp_path" "$claim_path" 2>/dev/null; then
		rm -f "$temp_path"
		return 1
	fi
	printf '%s' "$claim_path"
}

restore_activation_quarantine() {
	local quarantine_path="$1" lock_path="$2"
	# A hard link is an exclusive restore: it can never overwrite a canonical
	# path created by a newer owner while reclamation was being validated.
	if ln "$quarantine_path" "$lock_path" 2>/dev/null; then
		rm -f "$quarantine_path"
		return 0
	fi
	# EEXIST means a newer canonical owner won and must be preserved. Any
	# hard-link failure while canonical is absent is fail-closed: the observed
	# owner remains in quarantine and this contender must not activate.
	[[ -e "$lock_path" ]] && return 0
	return 1
}

reclaim_activation_lock() {
	local lock_path="$1" observed_raw="$2" allow_corrupt="$3" owner_id="$4" successor_raw="$5" deadline="$6"
	local quarantine_path quarantined_raw
	quarantine_path="${lock_path}.quarantine.${owner_id}.${RANDOM}"
	while [[ -e "$quarantine_path" ]]; do
		quarantine_path="${lock_path}.quarantine.${owner_id}.${RANDOM}"
	done
	if ! mv "$lock_path" "$quarantine_path" 2>/dev/null; then
		return 1
	fi
	quarantined_raw="$(cat "$quarantine_path" 2>/dev/null || true)"
	if [[ "$quarantined_raw" != "$observed_raw" ]]; then
		restore_activation_quarantine "$quarantine_path" "$lock_path" || return 2
		return 1
	fi
	if read_activation_lock "$quarantined_raw"; then
		if ! activation_lock_owner_is_stale; then
			restore_activation_quarantine "$quarantine_path" "$lock_path" || return 2
			return 1
		fi
	elif [[ "$allow_corrupt" != 1 ]]; then
		restore_activation_quarantine "$quarantine_path" "$lock_path" || return 2
		return 1
	fi
	rm -f "$quarantine_path"
	local attempt=0
	while ((attempt < 20)); do
		(($(activation_lock_now_ms) < deadline)) || return 1
		if (
			set -o noclobber
			umask 077
			printf '%s\n' "$successor_raw" >"$lock_path"
		) 2>/dev/null; then
			return 0
		fi
		activation_lock_sleep 1
		attempt=$((attempt + 1))
	done
	return 1
}

claim_and_reclaim_activation_lock() {
	local lock_path="$1" observed_raw="$2" allow_corrupt="$3" owner_id="$4" successor_raw="$5" deadline="$6"
	local claim_path first_claim current_raw result=1
	claim_path="$(create_activation_reclaim_claim "$lock_path" "$owner_id" "$successor_raw")" || return 1
	first_claim="$(first_activation_reclaim_claim "$lock_path")"
	if [[ "$first_claim" == "$claim_path" ]]; then
		current_raw="$(cat "$lock_path" 2>/dev/null || true)"
		if [[ "$current_raw" == "$observed_raw" ]]; then
			if reclaim_activation_lock "$lock_path" "$current_raw" "$allow_corrupt" "$owner_id" "$successor_raw" "$deadline"; then
				result=0
			else
				result=$?
			fi
		fi
	fi
	rm -f "$claim_path"
	return "$result"
}

# Cross-language activation lock shared by install.sh, install.ps1, and the
# in-process native updater. Bash noclobber makes creation atomic (O_EXCL);
# every implementation uses the same JSON fields and token-checked release.
acquire_activation_lock() {
	local version="$1" lock_path="$2"
	local deadline corrupt_since=0 holder="" raw local_hostname process_start process_start_json activation_record reclaim_result attempted=0

	deadline=$(($(activation_lock_now_ms) + ACTIVATION_LOCK_TIMEOUT_MS))
	mkdir -p "$(dirname "$lock_path")"
	ACTIVATION_LOCK_OWNER_ID="$$-$(date +%s)-$RANDOM"
	local_hostname="$(activation_lock_hostname)"
	process_start="$(activation_lock_process_start_id "$$")"
	if [[ -n "$process_start" ]]; then
		process_start_json="\"$(json_escape "$process_start")\""
	else
		process_start_json=null
	fi
	activation_record="$(printf '{"schemaVersion":1,"scope":"activation","pid":%s,"version":"%s","execPath":"install.sh","ownerId":"%s","acquiredAt":"%s","hostname":"%s","processStartId":%s}' \
		"$$" "$(json_escape "$version")" "$(json_escape "$ACTIVATION_LOCK_OWNER_ID")" "$(iso_now)" "$(json_escape "$local_hostname")" "$process_start_json")"

	while :; do
		if ((attempted == 1 && $(activation_lock_now_ms) >= deadline)); then
			if [[ -n "$holder" ]]; then
				err "Activation lock held by pid $holder while activating version $version"
			else
				err "Activation lock held while activating version $version"
			fi
			return 1
		fi
		attempted=1
		if [[ -n "$(first_activation_reclaim_claim "$lock_path")" ]]; then
			if (($(activation_lock_now_ms) >= deadline)); then
				err "Activation reclamation is already in progress for version $version"
				return 1
			fi
			activation_lock_poll_until "$deadline" || continue
			continue
		fi
		if (
			set -o noclobber
			umask 077
			printf '%s\n' "$activation_record" >"$lock_path"
		) 2>/dev/null; then
			if [[ -z "$(first_activation_reclaim_claim "$lock_path")" ]]; then
				return 0
			fi
			release_activation_lock "$lock_path" "$ACTIVATION_LOCK_OWNER_ID"
			continue
		fi
		if [[ ! -e "$lock_path" ]]; then
			if (($(activation_lock_now_ms) >= deadline)); then
				err "Could not create activation lock at $lock_path"
				return 1
			fi
			mkdir -p "$(dirname "$lock_path")" || return 1
			activation_lock_poll_until "$deadline" || continue
			continue
		fi

		raw="$(cat "$lock_path" 2>/dev/null || true)"

		if read_activation_lock "$raw"; then
			corrupt_since=0
			holder="$ACTIVATION_READ_PID"
			if activation_lock_owner_is_stale; then
				if claim_and_reclaim_activation_lock "$lock_path" "$raw" 0 "$ACTIVATION_LOCK_OWNER_ID" "$activation_record" "$deadline"; then
					return 0
				else
					reclaim_result=$?
					if ((reclaim_result == 2)); then
						err "Could not restore activation lock quarantine at $lock_path; refusing activation"
						return 1
					fi
				fi
			fi
		else
			holder=""
			if ((corrupt_since == 0)); then
				corrupt_since="$(activation_lock_now_ms)"
			elif (($(activation_lock_now_ms) - corrupt_since >= ACTIVATION_LOCK_CORRUPT_GRACE_MS)); then
				if claim_and_reclaim_activation_lock "$lock_path" "$raw" 1 "$ACTIVATION_LOCK_OWNER_ID" "$activation_record" "$deadline"; then
					return 0
				else
					reclaim_result=$?
					if ((reclaim_result == 2)); then
						err "Could not restore activation lock quarantine at $lock_path; refusing activation"
						return 1
					fi
				fi
				corrupt_since=0
			fi
		fi

		if (($(activation_lock_now_ms) >= deadline)); then
			if [[ -n "$holder" ]]; then
				err "Activation lock held by pid $holder while activating version $version"
			else
				err "Activation lock held while activating version $version"
			fi
			return 1
		fi
		activation_lock_poll_until "$deadline" || true
	done
}

release_activation_lock() {
	local lock_path="$1" owner_id="$2" current_owner quarantine_path
	[[ -f "$lock_path" ]] || return 0
	[[ -n "$owner_id" ]] || return 0
	quarantine_path="${lock_path}.quarantine.${owner_id}.release.${RANDOM}"
	while [[ -e "$quarantine_path" ]]; do
		quarantine_path="${lock_path}.quarantine.${owner_id}.release.${RANDOM}"
	done
	if ! mv "$lock_path" "$quarantine_path" 2>/dev/null; then
		return 0
	fi
	current_owner="$(sed -n 's/.*"ownerId"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$quarantine_path" 2>/dev/null | head -1)"
	if [[ "$current_owner" == "$owner_id" ]]; then
		rm -f "$quarantine_path"
	else
		if ! restore_activation_quarantine "$quarantine_path" "$lock_path"; then
			err "Could not restore activation lock quarantine at $lock_path; ownership remains quarantined"
			return 1
		fi
	fi
}

begin_transaction() {
	local id="$1" kind="$2" version="$3" staging="$4" path="$5"
	local dir="${path%/*}" attempt
	# Older installers and native retention may prune the empty directory
	# after mkdir. Match the native writer's three attempts for that race.
	for attempt in 1 2 3; do
		mkdir -p "$dir" || return 1
		if {
			cat >"$path.tmp" <<JSON
{
  "schemaVersion": 1,
  "id": "$(json_escape "$id")",
  "kind": "$(json_escape "$kind")",
  "pid": $$,
  "version": "$(json_escape "$version")",
  "stagingDir": "$(json_escape "$staging")",
  "startedAt": "$(iso_now)"
}
JSON
		} 2>/dev/null; then
			# Readers scan *.json. Publish only a complete record.
			mv -f "$path.tmp" "$path"
			return
		fi
		if [[ -d "$dir" || "$attempt" == 3 ]]; then
			printf 'Could not write installer transaction %s\n' "$path" >&2
			return 1
		fi
	done
}

finish_transaction() {
	local path="$1"
	rm -f "$path" "$path.tmp"
}

# Does this path genuinely live under our staging root?
#
# The value comes out of a transaction JSON file, and what happens next is
# `rm -rf`, so it is attacker-shaped input even though only the same user can
# write it. The previous test was a bare string prefix, which accepted two
# things it should not have:
#
#   - traversal — `$CACHE_DIR/staging/../../../.ssh` starts with the prefix and
#     resolves somewhere else entirely;
#   - siblings — with no `/` boundary, `$CACHE_DIR/staging-old` matched too.
#
# `realpath` is not portable enough to rely on here (BSD and GNU differ, and it
# is absent on some minimal images), but `cd` + `pwd -P` resolves symlinks in any
# POSIX shell, which covers the case a textual check cannot: a staging directory
# that *is* a symlink pointing out of the cache passes every string test and then
# takes the `rm -rf` somewhere else entirely.
#
# The textual checks stay in front of it, because resolution needs the directory
# to exist and a path that never existed is not ours to delete either way. This
# mirrors `isInsideStagingRoot` in
# `apps/cli/src/services/update/native-installer/install-layout.ts`, which
# resolves both paths and refuses anything that escapes the root.
is_inside_staging_root() {
	local candidate="$1"
	local root="$CACHE_DIR/staging"
	[[ -n "$candidate" ]] || return 1
	case "$candidate" in
	.. | ../* | */../* | */..) return 1 ;;
	esac
	case "$candidate" in
	"$root"/?*) ;;
	*) return 1 ;;
	esac

	# Not a directory: nothing to recurse into, and the textual checks already
	# proved the name is inside the root.
	[[ -d "$candidate" ]] || return 0

	local resolved resolved_root
	resolved="$(cd -- "$candidate" 2>/dev/null && pwd -P)" || return 1
	resolved_root="$(cd -- "$root" 2>/dev/null && pwd -P)" || return 1
	# Re-test after resolution: a symlinked staging dir now shows its real path.
	case "$resolved" in
	"$resolved_root"/?*) return 0 ;;
	esac
	return 1
}

# Remove transaction records whose owning PID is dead, and delete any staging
# directories those records still point at. Safe to call under a version lock.
cleanup_abandoned_transactions() {
	local txn_dir="$DATA_DIR/transactions"
	[[ -d "$txn_dir" ]] || return 0
	local path holder staging_dir id
	# A hard stop before rename bypasses the EXIT trap. Only unlink our own
	# unpublished record. Never use its contents to authorize staging removal.
	for path in "$txn_dir"/*.json.tmp; do
		[[ -f "$path" && ! -L "$path" ]] || continue
		id="${path##*/}"
		id="${id%.json.tmp}"
		[[ "$id" =~ ^[1-9][0-9]*-([1-9][0-9]{0,8})$ ]] || continue
		holder="${BASH_REMATCH[1]}"
		if kill -0 "$holder" 2>/dev/null || ps -p "$holder" >/dev/null 2>&1; then
			continue
		fi
		grep -Fxq "  \"id\": \"$id\"," "$path" 2>/dev/null || continue
		grep -Fxq "  \"pid\": $holder," "$path" 2>/dev/null || continue
		rm -f "$path"
	done
	for path in "$txn_dir"/*.json; do
		[[ -f "$path" ]] || continue
		holder="$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\([0-9]*\).*/\1/p' "$path" 2>/dev/null | head -1)" || continue
		if [[ -n "$holder" ]] && kill -0 "$holder" 2>/dev/null; then
			continue
		fi
		staging_dir="$(sed -n 's/.*"stagingDir"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$path" 2>/dev/null | head -1)" || continue
		if is_inside_staging_root "$staging_dir"; then
			rm -rf "$staging_dir" 2>/dev/null || true
			rmdir "$(dirname "$staging_dir")" 2>/dev/null || true
		fi
		rm -f "$path"
	done
	rmdir "$CACHE_DIR/staging" 2>/dev/null || true
	# Another version may be between mkdir and its first transaction write.
	# The transaction directory is shared, even under a per-version lock.
}

activate_launcher() {
	local version_path="$1" launcher="$2" version="$3"
	local tmp_link
	mkdir -p "$(dirname "$launcher")"
	tmp_link="${launcher}.tmp.$$"
	rm -f "$tmp_link"
	if [[ -n "$PROFILE_DIR" ]]; then
		# The profile launcher is a wrapper that binds its own profile and execs
		# the active versioned payload — byte-identical to the one the native
		# installer writes so uninstall ownership checks recognize it.
		cat >"$tmp_link" <<-EOF || return 1
			#!/bin/sh
			case \$0 in */*) launcher_dir=\${0%/*} ;; *) launcher_dir=. ;; esac
			profile=\$(CDPATH= cd -L -- "\$launcher_dir/.." && pwd -L) || exit 2
			export KUNAI_CONFIG_DIR="\$profile"
			exec "\$profile/data/versions/${version}/kunai" "\$@"
		EOF
		chmod +x "$tmp_link" || return 1
	else
		ln -sfn "$version_path" "$tmp_link" || return 1
	fi
	mv -f "$tmp_link" "$launcher"
}

snapshot_launcher() {
	local launcher="$1"
	LAUNCHER_SNAPSHOT_KIND="missing"
	LAUNCHER_SNAPSHOT_TARGET=""
	LAUNCHER_SNAPSHOT_BACKUP="${launcher}.activation-backup.$$"
	rm -f "$LAUNCHER_SNAPSHOT_BACKUP"
	if [[ -L "$launcher" ]]; then
		LAUNCHER_SNAPSHOT_KIND="symlink"
		LAUNCHER_SNAPSHOT_TARGET="$(readlink "$launcher")" || return 1
	elif [[ -e "$launcher" ]]; then
		LAUNCHER_SNAPSHOT_KIND="file"
		cp -p "$launcher" "$LAUNCHER_SNAPSHOT_BACKUP" || return 1
	fi
}

restore_launcher_snapshot() {
	local launcher="$1" tmp_link
	case "$LAUNCHER_SNAPSHOT_KIND" in
	symlink)
		tmp_link="${launcher}.restore.$$"
		rm -f "$tmp_link"
		ln -s "$LAUNCHER_SNAPSHOT_TARGET" "$tmp_link" || return 1
		mv -f "$tmp_link" "$launcher" || return 1
		;;
	file)
		[[ -f "$LAUNCHER_SNAPSHOT_BACKUP" ]] || return 1
		mv -f "$LAUNCHER_SNAPSHOT_BACKUP" "$launcher" || return 1
		;;
	missing) rm -f "$launcher" ;;
	*) return 1 ;;
	esac
}

discard_launcher_snapshot() {
	[[ -n "$LAUNCHER_SNAPSHOT_BACKUP" ]] && rm -f "$LAUNCHER_SNAPSHOT_BACKUP"
	LAUNCHER_SNAPSHOT_KIND="missing"
	LAUNCHER_SNAPSHOT_TARGET=""
	LAUNCHER_SNAPSHOT_BACKUP=""
}

detect_musl() {
	[[ "$(uname -s)" == Linux ]] || return 1
	case "$(ldd --version 2>&1)" in
	*[Mm][Uu][Ss][Ll]*) return 0 ;;
	esac
	if [[ -r /proc/self/maps ]] && grep -q musl /proc/self/maps 2>/dev/null; then return 0; fi
	return 1
}

# Delimited so the block can be found again — to avoid writing it twice, and so
# `kunai uninstall` (or a human) can remove exactly what was added.
KUNAI_PATH_BLOCK_BEGIN="# >>> kunai installer >>>"
KUNAI_PATH_BLOCK_END="# <<< kunai installer <<<"

# Every file that must carry the PATH line for this shell, newline separated.
#
# One file is not always enough, because bash splits its startup by shell kind:
# .bashrc is read by interactive *non-login* shells (a Linux terminal emulator)
# and .bash_profile/.profile by *login* shells (macOS Terminal, `bash -l`, and
# an `su -` session). Debian happens to source .bashrc from .profile, which
# hides the split; Alpine and macOS do not, and writing only .bashrc there
# leaves `kunai` missing from exactly the shell the user opens. Write both.
#
# zsh needs only .zshrc: unlike bash, zsh reads it for every interactive shell,
# login or not. .zprofile would cover macOS Terminal but not a Linux terminal
# emulator, so it is the weaker choice, not the safer one.
path_rc_files() {
	case "$(basename "${SHELL:-sh}")" in
	zsh) printf '%s\n' "$HOME/.zshrc" ;;
	bash)
		printf '%s\n' "$HOME/.bashrc"
		# Only one login file, or the line is applied twice on a login shell.
		if [[ -f "$HOME/.bash_profile" ]]; then
			printf '%s\n' "$HOME/.bash_profile"
		elif [[ -f "$HOME/.bash_login" ]]; then
			printf '%s\n' "$HOME/.bash_login"
		else
			printf '%s\n' "$HOME/.profile"
		fi
		;;
	fish) printf '%s\n' "$HOME/.config/fish/conf.d/kunai.fish" ;;
	*) printf '%s\n' "$HOME/.profile" ;;
	esac
}

# Append the PATH line to the user's shell rc file.
#
# A script cannot change its parent shell's environment, so printing advice was
# the same as doing nothing for anyone who did not already have the directory on
# PATH — the install "succeeded" and `kunai` was not found. Writing the rc file
# is what rustup, bun, and Homebrew all do, and it is what makes this one-click.
# Skipped entirely under --skip-path-update / KUNAI_SKIP_PATH_UPDATE.
persist_path() {
	local dir="$1" line rc_file wrote=0 activate="" escaped

	if [[ "$(basename "${SHELL:-sh}")" == "fish" ]]; then
		escaped="${dir//\\/\\\\}"
		line="fish_add_path -- '${escaped//\'/\\\'}'"
	else
		escaped="${dir//\'/\'\\\'\'}"
		line="export PATH='$escaped':\"\$PATH\""
	fi

	while IFS= read -r rc_file; do
		[[ -n "$rc_file" ]] || continue

		if [[ -f "$rc_file" ]] && { grep -Fxq "$line" "$rc_file" || grep -Fxq "export PATH=\"$dir:\$PATH\"" "$rc_file" || grep -Fxq "fish_add_path $dir" "$rc_file"; }; then
			info "PATH already persisted in $rc_file."
			wrote=1
			[[ -n "$activate" ]] || activate="$rc_file"
			continue
		fi

		if [[ "$DRY" == 1 ]]; then
			info "[dry-run] would add $dir to PATH in $rc_file"
			wrote=1
			continue
		fi

		mkdir -p "$(dirname "$rc_file")" 2>/dev/null || {
			warn "Could not create $(dirname "$rc_file")."
			continue
		}
		{
			printf '\n%s\n' "$KUNAI_PATH_BLOCK_BEGIN"
			printf '%s\n' "$line"
			printf '%s\n' "$KUNAI_PATH_BLOCK_END"
		} >>"$rc_file" 2>/dev/null || {
			warn "Could not write $rc_file."
			continue
		}

		info "Added $(short_path "$dir") to PATH in $(short_path "$rc_file")."
		wrote=1
		[[ -n "$activate" ]] || activate="$rc_file"
	done <<<"$(path_rc_files)"

	if [[ "$wrote" == 0 ]]; then
		warn "Could not persist PATH; add '$line' to your shell profile yourself."
		return 1
	fi
	# One copy-pasteable line, so the user need not open a new terminal. Said at
	# the end, where the command it makes possible is.
	ACTIVATE_WITH="$activate"
	return 0
}

path_hint() {
	local dir="$1"
	if [[ -n "$PROFILE_DIR" ]]; then
		# A profile install never edits shell rc files: the profile-local
		# wrapper binds its own profile, so only PATH convenience is needed.
		local quoted
		printf -v quoted '%q' "$dir"
		info "Profile install: PATH was not changed. In this Bash session run:"
		info "  export PATH=$quoted:\"\$PATH\""
		info "  $quoted/kunai upgrade"
		return 0
	fi
	case ":$PATH:" in
	*":$dir:"*)
		# The directory is on PATH, but saying so right after reporting that a
		# different kunai wins reads as a contradiction and buries the warning.
		# The conflict block has already said everything true about this case.
		[[ "$PATH_CONFLICT_REPORTED" == 1 ]] && return 0
		if [[ "$DRY" == 1 || "$SKIP_PATH_UPDATE" == 1 ]] || default_bash_path_is_ready "$dir"; then
			info "kunai is on PATH ($dir)."
			return 0
		fi
		;;
	esac

	if [[ "$SKIP_PATH_UPDATE" == 1 ]]; then
		warn "$dir is not on PATH, and PATH updates are disabled."
		info "Add it yourself: export PATH=\"$dir:\$PATH\""
		return 0
	fi

	# persist_path already explains itself on failure; it is not fatal, since
	# the binary is installed either way.
	persist_path "$dir" || return 0
	# Make the just-installed binary usable for the rest of THIS script too
	# (verification steps, `kunai --version`), not only in the next shell.
	export PATH="$dir:$PATH"
}

run_bounded_startup_check() {
	local child watchdog sleeper status=0
	"$@" </dev/null &
	child=$!
	(
		sleep 10 &
		sleeper=$!
		trap 'kill "$sleeper" 2>/dev/null || true; exit 0' TERM
		wait "$sleeper" || exit 0
		kill -KILL "$child" 2>/dev/null || true
	) &
	watchdog=$!
	wait "$child" 2>/dev/null || status=$?
	kill "$watchdog" 2>/dev/null || true
	wait "$watchdog" 2>/dev/null || true
	return "$status"
}

default_bash_path_is_ready() {
	local dir="$1" remaining=":$PATH:" shell="${SHELL:-sh}" mode
	[[ "$HOST_OS" == linux && "$dir" == "$HOME/.local/bin" && "${shell##*/}" == bash ]] || return 0
	# A login profile can add ~/.local/bin without an interactive rc doing the
	# same. Remove the inherited entry before testing each startup mode.
	while [[ "$remaining" == *":$dir:"* ]]; do
		remaining="${remaining//":$dir:"/:}"
	done
	remaining="${remaining#:}"
	remaining="${remaining%:}"
	for mode in -lc -ic; do
		PATH="$remaining" run_bounded_startup_check "$BASH" "$mode" \
			"[[ \":\$PATH:\" == *\":\$1:\"* ]]" bash "$dir" >/dev/null 2>&1 || return 1
	done
}

smoke_native_binary() {
	local executable="$1" output="$2" status
	if DO_NOT_TRACK=1 CI=1 run_bounded_startup_check "$executable" --version >"$output" 2>&1; then
		return 0
	else
		status=$?
		cat "$output" >&2
		err "Kunai startup check failed (exit $status, 10-second limit)."
		return 1
	fi
}

read_previous_active_version() {
	local manifest_path="$CONFIG_DIR/install.json"
	[[ -f "$manifest_path" ]] || return 0
	local ver
	ver="$(sed -n 's/.*"activeVersion"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$manifest_path" | head -1)"
	if [[ -z "$ver" ]]; then
		ver="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$manifest_path" | head -1)"
	fi
	[[ -n "$ver" ]] && parse_canonical_version "$ver" >/dev/null && printf '%s\n' "$ver"
}

install_binary() {
	local os arch translated asset archive base url sums archive_url archive_sums resolved_version version_path versions_dir
	local staging txn_id txn_path lock_path staged_bin staged_sums staged_archive staged_archive_sums staged_tar
	local want got size_bytes archive_want archive_got archive_size archive_source_url archive_available archive_name_used
	local target previous activation_previous kind metadata_path
	local activation_lock_path

	os="$(detect_os)"
	arch="$(detect_arch)"
	# Rosetta reports its translated process as x86_64; only Apple's exact
	# translated marker is enough evidence to select the native arm64 build.
	if [[ "$os" == darwin && "$arch" == x64 ]]; then
		translated="$(sysctl -n sysctl.proc_translated 2>/dev/null || true)"
		[[ "$translated" == 1 ]] && arch="arm64"
	fi
	if [[ "$os" == unknown || "$arch" == unknown ]]; then
		err "No prebuilt binary for this OS/arch ($(uname -s)/$(uname -m))."
		err "Supported: android|linux|darwin x x64|arm64. Try --method npm or --method source."
		exit 1
	fi
	if [[ "$os" == android ]]; then
		asset="kunai-android-${arch}"
		target="android-${arch}-bionic"
	elif [[ "$os" == linux ]] && detect_musl; then
		asset="kunai-linux-${arch}-musl"
		target="linux-${arch}-musl"
	else
		asset="kunai-${os}-${arch}"
		target="${os}-${arch}"
		[[ "$os" == linux ]] && target="linux-${arch}-gnu"
	fi
	[[ "$DRY" == 1 ]] && info "Detected native target: $target"

	# Validate pinned versions before any filesystem mutation or network I/O.
	if [[ "$VERSION" != latest ]]; then
		resolved_version="$(normalize_requested_version "$VERSION")" || {
			err "Invalid version: $VERSION (expected exact major.minor.patch)."
			exit 1
		}
	elif [[ "$DRY" == 1 ]]; then
		resolved_version="dry-run"
	else
		resolved_version="$(resolve_published_version)"
	fi

	base="$KUNAI_DL_BASE/download/v$resolved_version"
	url="$base/$asset"
	sums="$base/SHA256SUMS"
	archive="${asset}.tar.gz"
	archive_decompressor=gzip
	archive_url="$base/$archive"
	archive_sums="$base/SHA256SUMS.archives"

	versions_dir="$DATA_DIR/versions"
	version_path="$versions_dir/$resolved_version/kunai"

	if [[ "$DRY" == 1 ]]; then
		info "Downloading $asset (v$resolved_version) ..."
		info "[dry-run] curl (bounded) $archive_sums -o <staging>/SHA256SUMS.archives"
		info "[dry-run] curl (bounded) $archive_url -o <staging>/$archive"
		info "[dry-run] verify archive, safely extract $asset, then verify against $sums"
		info "[dry-run] raw compatibility fallback is allowed only for archive HTTP 404/410"
		write_manifest binary "$resolved_version" "$BIN_DIR/kunai" "$version_path" "$target"
		info "[dry-run] would install kunai → $BIN_DIR/kunai (v$resolved_version at $version_path)"
		path_hint "$BIN_DIR"
		return
	fi

	require curl
	require sed
	require install

	previous="$(read_previous_active_version || true)"
	if [[ -n "$previous" && "$previous" != "$resolved_version" ]]; then
		kind="upgrade"
	else
		kind="install"
	fi

	staging="$CACHE_DIR/staging/$resolved_version/txn-$$-$(date +%s)"
	txn_id="$(date +%s)-$$"
	txn_path="$DATA_DIR/transactions/${txn_id}.json"
	lock_path="$DATA_DIR/locks/${resolved_version}.lock"
	activation_lock_path="$DATA_DIR/locks/activation.lock"
	staged_bin="$staging/$asset"
	staged_sums="$staging/SHA256SUMS"
	staged_archive="$staging/$archive"
	staged_archive_sums="$staging/SHA256SUMS.archives"
	staged_tar="$staging/$asset.tar"
	metadata_path="$versions_dir/$resolved_version/version.json"
	INSTALL_TXN_PATH="$txn_path"
	INSTALL_VERSION_LOCK_PATH="$lock_path"
	INSTALL_STAGING_PATH="$staging"
	INSTALL_ACTIVATION_LOCK_PATH="$activation_lock_path"
	INSTALL_ACTIVATION_LOCK_HELD=0
	INSTALL_LAUNCHER_ACTIVATED=0
	INSTALL_PRESERVE_LAUNCHER_SNAPSHOT=0

	cleanup_install_state() {
		if [[ "$INSTALL_ACTIVATION_LOCK_HELD" == 1 ]]; then
			if [[ "$INSTALL_LAUNCHER_ACTIVATED" == 1 ]]; then
				if ! restore_launcher_snapshot "$BIN_DIR/kunai" 2>/dev/null; then
					INSTALL_PRESERVE_LAUNCHER_SNAPSHOT=1
				fi
			fi
			release_activation_lock "$INSTALL_ACTIVATION_LOCK_PATH" "$ACTIVATION_LOCK_OWNER_ID" 2>/dev/null || true
			INSTALL_ACTIVATION_LOCK_HELD=0
		fi
		if [[ "$INSTALL_PRESERVE_LAUNCHER_SNAPSHOT" != 1 ]]; then
			discard_launcher_snapshot 2>/dev/null || true
		fi
		finish_transaction "$INSTALL_TXN_PATH" 2>/dev/null || true
		release_version_lock "$INSTALL_VERSION_LOCK_PATH" 2>/dev/null || true
		rm -rf "$INSTALL_STAGING_PATH" 2>/dev/null || true
		# Prune empty version/staging parents left by mkdir -p.
		rmdir "$(dirname "$INSTALL_STAGING_PATH")" 2>/dev/null || true
		rmdir "$CACHE_DIR/staging" 2>/dev/null || true
	}
	trap cleanup_install_state EXIT

	acquire_version_lock "$resolved_version" "$lock_path" || exit 1
	# Under the version lock: reclaim abandoned txn/staging residue for this
	# version so a crashed prior attempt cannot leave operational leftovers.
	cleanup_abandoned_transactions
	rm -rf "$CACHE_DIR/staging/$resolved_version"
	mkdir -p "$staging"
	begin_transaction "$txn_id" "$kind" "$resolved_version" "$staging" "$txn_path"

	info "Downloading $asset (v$resolved_version) ..."
	archive_available=1
	archive_got=""
	archive_size=""
	archive_source_url=""
	archive_name_used=""
	if ! bounded_download "$archive_sums" "$staged_archive_sums" "$DOWNLOAD_CHECKSUM_MAX_BYTES" "SHA256SUMS.archives"; then
		if [[ "$BOUNDED_DOWNLOAD_HTTP_STATUS" == 404 || "$BOUNDED_DOWNLOAD_HTTP_STATUS" == 410 ]]; then
			archive_available=0
			info "Archive checksums are unavailable for v$resolved_version; using the legacy raw asset."
		else
			download_failed_hint "SHA256SUMS.archives"
			exit 1
		fi
	fi

	if [[ "$archive_available" == 1 ]]; then
		verify_manifest_signature "$archive_sums" "$staged_archive_sums" SHA256SUMS.archives "$resolved_version" || exit 1
		# Releases from 0.3.x also sign a ~20% smaller .tar.zst. Take it when this
		# host can decompress it; an older release, or a host without zstd,
		# keeps the .tar.gz every installer understands.
		if command -v zstd >/dev/null 2>&1 &&
			checksum_for_asset "$staged_archive_sums" "$asset.tar.zst" >/dev/null; then
			archive="$asset.tar.zst"
			archive_decompressor=zstd
			archive_url="$base/$archive"
			staged_archive="$staging/$archive"
		fi
		if ! archive_want="$(checksum_for_asset "$staged_archive_sums" "$archive")"; then
			err "SHA256SUMS.archives must contain exactly one valid entry for $archive."
			exit 1
		fi
		if ! bounded_download "$archive_url" "$staged_archive" "$DOWNLOAD_ARCHIVE_MAX_BYTES" "$archive"; then
			if [[ "$BOUNDED_DOWNLOAD_HTTP_STATUS" == 404 || "$BOUNDED_DOWNLOAD_HTTP_STATUS" == 410 ]]; then
				archive_available=0
				info "Archive asset is unavailable for v$resolved_version; using the legacy raw asset."
			else
				download_failed_hint "$archive"
				exit 1
			fi
		fi
	fi

	if [[ "$archive_available" == 1 ]]; then
		archive_got="$(sha256_of "$staged_archive")"
		if [[ "$archive_want" != "$archive_got" ]]; then
			err "Checksum mismatch for $archive (expected $archive_want, got $archive_got)."
			exit 1
		fi
		archive_name_used="$archive"
	fi

	if ! bounded_download "$sums" "$staged_sums" "$DOWNLOAD_CHECKSUM_MAX_BYTES" "SHA256SUMS"; then
		download_failed_hint "SHA256SUMS"
		exit 1
	fi
	if [[ -z "$RELEASE_PUBLIC_KEY" ]]; then
		warn "No embedded release signing key. Verifying SHA-256 checksums only."
	fi
	verify_manifest_signature "$sums" "$staged_sums" SHA256SUMS "$resolved_version" || exit 1
	if ! want="$(checksum_for_asset "$staged_sums" "$asset")"; then
		err "SHA256SUMS has no entry for $asset, or has duplicate/malformed entries; the release is incomplete."
		exit 1
	fi

	if [[ "$archive_available" == 1 ]]; then
		if ! extract_release_tar "$staged_archive" "$staged_tar" "$asset" "$staged_bin" "$archive_decompressor"; then
			exit 1
		fi
		archive_size="$(wc -c <"$staged_archive" | tr -d ' ')"
		archive_source_url="$archive_url"
	else
		if ! bounded_download "$url" "$staged_bin" "$DOWNLOAD_MAX_BYTES" "$asset"; then
			download_failed_hint "$asset"
			exit 1
		fi
	fi
	if [[ ! -s "$staged_bin" ]]; then
		err "Downloaded or extracted asset $asset is empty; the release is incomplete."
		exit 1
	fi
	got="$(sha256_of "$staged_bin")"
	size_bytes="$(wc -c <"$staged_bin" | tr -d ' ')"
	if [[ "$size_bytes" -gt "$EXTRACTED_BINARY_MAX_BYTES" ]]; then
		err "Binary size $size_bytes exceeds the $EXTRACTED_BINARY_MAX_BYTES byte budget."
		exit 1
	fi
	if [[ "$want" != "$got" ]]; then
		err "Checksum mismatch for extracted $asset (expected $want, got $got)."
		exit 1
	fi

	mkdir -p "$(dirname "$version_path")"
	# Atomic install into version store: same-dir temp + rename.
	local version_tmp="${version_path}.tmp.$$"
	install -m 0755 "$staged_bin" "$version_tmp"
	mv -f "$version_tmp" "$version_path"

	write_version_metadata "$resolved_version" "$target" "$asset" "$got" "$size_bytes" "$url" "$metadata_path" \
		"$archive_name_used" "$archive_got" "$archive_size" "$archive_source_url"

	if [[ "$os" == darwin ]]; then
		xattr -d com.apple.quarantine "$version_path" 2>/dev/null || true

		# Ad-hoc sign on the user's own Mac.
		#
		# Release binaries are cross-compiled on Linux, where `codesign` does not
		# exist, so they arrive unsigned. Intel macOS tolerates that; Apple
		# Silicon does not — the kernel refuses to exec an unsigned arm64 binary
		# and the shell reports only "killed: 9", with nothing pointing at the
		# signature as the cause. `codesign --sign -` is a local, identity-free
		# signature that satisfies the loader; it is not notarization and makes
		# no claim about provenance, which the checksum verified above already
		# covers.
		if [[ "$arch" == arm64 ]] && have codesign; then
			if codesign --force --sign - "$version_path" 2>/dev/null; then
				info "Ad-hoc signed the binary for Apple Silicon."
			else
				warn "Could not ad-hoc sign $version_path; if macOS reports 'killed',"
				warn "run: codesign --force --sign - \"$version_path\""
			fi
		fi
		info "Cleared macOS quarantine when present (Gatekeeper may still prompt on first launch)."
	fi

	acquire_activation_lock "$resolved_version" "$activation_lock_path" || exit 1
	INSTALL_ACTIVATION_LOCK_HELD=1
	# Another version may have activated during this download. Read shared state
	# under the cross-version lock before publishing the launcher and manifest.
	activation_previous="$(read_previous_active_version || true)"
	if ! snapshot_launcher "$BIN_DIR/kunai"; then
		err "Could not snapshot the current launcher before activation."
		exit 1
	fi
	if ! activate_launcher "$version_path" "$BIN_DIR/kunai" "$resolved_version"; then
		err "Could not activate the launcher for version $resolved_version."
		exit 1
	fi
	INSTALL_LAUNCHER_ACTIVATED=1

	if ! smoke_native_binary "$version_path" "$staging/version-check.log"; then
		if [[ "$target" == *-musl ]]; then
			if have apk; then
				err "On Alpine, run: sudo apk add libstdc++ libgcc"
			else
				err "Install your distribution's libstdc++ and libgcc runtime libraries."
			fi
		fi
		err "Versioned files remain at $version_path. Re-run the installer with --version $resolved_version after fixing the startup error."
		exit 1
	fi

	local prev_arg=""
	if [[ -n "$activation_previous" && "$activation_previous" != "$resolved_version" ]]; then
		prev_arg="$activation_previous"
	fi
	if ! write_manifest binary "$resolved_version" "$BIN_DIR/kunai" "$version_path" "$target" "$got" "$prev_arg" \
		"$asset" "$size_bytes" "$url" "$archive_name_used" "$archive_got" "$archive_size" "$archive_source_url"; then
		err "Could not publish install.json; restoring the previous launcher."
		if ! restore_launcher_snapshot "$BIN_DIR/kunai"; then
			err "Launcher restoration failed; inspect $LAUNCHER_SNAPSHOT_BACKUP before retrying."
			INSTALL_PRESERVE_LAUNCHER_SNAPSHOT=1
		fi
		INSTALL_LAUNCHER_ACTIVATED=0
		exit 1
	fi
	INSTALL_LAUNCHER_ACTIVATED=0
	discard_launcher_snapshot
	release_activation_lock "$activation_lock_path" "$ACTIVATION_LOCK_OWNER_ID"
	INSTALL_ACTIVATION_LOCK_HELD=0

	finish_transaction "$txn_path"
	release_version_lock "$lock_path"
	rm -rf "$staging"
	rmdir "$(dirname "$staging")" 2>/dev/null || true
	rmdir "$CACHE_DIR/staging" 2>/dev/null || true
	trap - EXIT

	info "Installed kunai v$resolved_version in $(short_path "$BIN_DIR")"
	fetch_release_marker "$base" "$activation_previous" "$resolved_version"
	report_path_winner
	path_hint "$BIN_DIR"
}

# Every kunai on PATH, in lookup order. `command -v` reports only the winner,
# which is precisely what hides this problem: a stale shim earlier in PATH
# shadows the build we just installed.
list_path_kunai() {
	local dir
	while IFS= read -r -d ':' dir || [[ -n "$dir" ]]; do
		[[ -n "$dir" && -x "$dir/kunai" ]] && printf '%s\n' "$dir/kunai"
	done <<<"$PATH:"
}

# A native install leaves any older npm/bun global install in place, and those
# usually sit earlier in PATH — so `kunai` would keep running the old build
# while the installer claims success.
#
# We report this rather than removing it. Another package manager's global tree
# is that package manager's to own: uninstalling behind its back desyncs its
# bookkeeping, and silently deleting software a user installed deliberately is
# a surprise no installer should spring. Naming the conflict and the exact
# remediation leaves them in control.
# Map one conflicting `kunai` on PATH to the command that removes it.
#
# This used to test only the PATH winner against npm and bun. A winner from any
# other manager — fnm shims a node install under /run/user/…/fnm_multishells,
# volta, asdf, pnpm, a plain copy in /usr/local/bin — matched nothing, so the
# installer printed a "fix it" header with no fix under it. Every branch here
# ends in a line the user can run, and the fallback names the path so an
# unrecognised manager is still actionable.
path_conflict_remedy() {
	local entry="$1"
	case "$entry" in
	*/.bun/*)
		printf 'bun remove --global %s' "$KUNAI_PACKAGE"
		;;
	*node_modules* | */npm/* | */.npm-global/* | */fnm_multishells/* | */.nvm/* | */.volta/* | */.asdf/*)
		# Node version managers shim whatever npm installed into the active
		# runtime, so the removal is still npm's — run it under that runtime.
		printf 'npm uninstall -g %s' "$KUNAI_PACKAGE"
		;;
	*/pnpm/*)
		printf 'pnpm remove --global %s' "$KUNAI_PACKAGE"
		;;
	*/.yarn/* | */yarn/global/*)
		printf 'yarn global remove %s' "$KUNAI_PACKAGE"
		;;
	*/homebrew/* | */Cellar/*)
		printf 'brew uninstall kunai'
		;;
	*)
		printf '# remove or rename %s' "$entry"
		;;
	esac
}

report_path_winner() {
	local launcher="$BIN_DIR/kunai" found others=() entry winner remedy seen
	local remedies=()
	[[ "$DRY" == 1 ]] && return 0

	winner="$(command -v kunai 2>/dev/null || true)"
	[[ "$winner" == "$launcher" ]] && return 0

	while IFS= read -r found; do
		[[ "$found" == "$launcher" ]] && continue
		others+=("$found")
	done < <(list_path_kunai)

	[[ "${#others[@]}" -eq 0 ]] && return 0

	printf '\n'
	info "PATH winner: $winner"
	warn "Another kunai comes earlier on your PATH and will keep running instead:"
	for entry in "${others[@]}"; do
		printf '    %s\n' "$entry"
	done
	printf '\n'
	warn "This install is at $launcher, but 'kunai' currently resolves to $winner."
	printf '  Fix it any of these ways:\n'
	# Every conflicting entry gets its own line, not just the winner: removing
	# the winner only promotes the next one, so a user told about one of three
	# installs runs this three times. Deduplicated because two entries can share
	# a manager.
	remedies=()
	for entry in "${others[@]}"; do
		remedy="$(path_conflict_remedy "$entry")"
		[[ -z "$remedy" ]] && continue
		for seen in ${remedies[@]+"${remedies[@]}"}; do
			[[ "$seen" == "$remedy" ]] && continue 2
		done
		remedies+=("$remedy")
	done
	for remedy in ${remedies[@]+"${remedies[@]}"}; do
		printf '    %s\n' "$remedy"
	done
	printf '    # …or put %s earlier in your PATH\n' "$BIN_DIR"
	printf '\n'
	printf '  Then open a new shell and confirm with: command -v kunai\n'
	PATH_CONFLICT_REPORTED=1
}

ensure_bun() {
	if have bun; then
		info "bun found: $(command -v bun)"
		return
	fi
	if ask "Bun is required for this method. Install it from bun.sh now?" y; then
		run bash -c 'curl -fsSL https://bun.sh/install | bash'
		export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
		export PATH="$BUN_INSTALL/bin:$PATH"
		have bun || {
			err "Bun installed but not on PATH. Open a new shell and re-run."
			exit 1
		}
	else
		err "Bun is required for --method $METHOD."
		exit 1
	fi
}

install_npm() {
	local resolved launcher npm_root dir publication_lock="$DATA_DIR/locks/activation.lock" publication_owner publication_version
	require node
	require npm
	if [[ "$VERSION" != latest ]]; then
		resolved="$(normalize_requested_version "$VERSION")" || {
			err "Invalid version: $VERSION (expected exact major.minor.patch)."
			exit 1
		}
	else
		resolved="latest"
	fi
	if [[ "$DRY" == 0 ]]; then
		launcher="$(resolve_owned_package_launcher npm)" && npm_root="$(npm root -g 2>/dev/null)" && [[ -n "$npm_root" ]] || {
			err "Could not resolve npm's global installation directories."
			exit 1
		}
		for dir in "$(dirname "$launcher")" "$npm_root" "$(dirname "$npm_root/$KUNAI_PACKAGE")" "$npm_root/$KUNAI_PACKAGE"; do
			while [[ ! -e "$dir" && ! -L "$dir" ]]; do dir="$(dirname "$dir")"; done
			if [[ ! -d "$dir" || ! -w "$dir" || ! -x "$dir" ]]; then
				err "npm's global installation directory is not writable: $dir"
				err 'Run npm config set prefix ~/.local and retry, or use --method binary.'
				exit 1
			fi
		done
		publication_version="$resolved"
		[[ "$publication_version" == latest ]] && publication_version="0.0.0"
		mkdir -p "$DATA_DIR/locks" || exit 1
		acquire_activation_lock "$publication_version" "$publication_lock" || exit 1
		publication_owner="$ACTIVATION_LOCK_OWNER_ID"
		trap 'release_activation_lock "$publication_lock" "$publication_owner" 2>/dev/null || true' EXIT
	fi
	info "Installing $KUNAI_PACKAGE with npm..."
	if [[ "$resolved" == latest ]]; then
		run npm install -g "$KUNAI_PACKAGE"
	else
		run npm install -g "${KUNAI_PACKAGE}@${resolved}"
	fi
	resolved="$(finalize_package_active_version npm "$resolved")" || exit 1
	if [[ "$DRY" == 1 ]]; then launcher="kunai"; fi
	write_manifest npm-global "${resolved}" "$launcher"
	[[ "$DRY" == 1 ]] || release_activation_lock "$publication_lock" "$publication_owner"
	[[ "$DRY" == 1 ]] || trap - EXIT
	[[ "$DRY" == 1 ]] || path_hint "$(dirname "$launcher")"
}

install_bun() {
	local resolved launcher publication_lock="$DATA_DIR/locks/activation.lock" publication_owner publication_version
	ensure_bun
	if [[ "$VERSION" != latest ]]; then
		resolved="$(normalize_requested_version "$VERSION")" || {
			err "Invalid version: $VERSION (expected exact major.minor.patch)."
			exit 1
		}
	else
		resolved="latest"
	fi
	if [[ "$DRY" == 0 ]]; then
		publication_version="$resolved"
		[[ "$publication_version" == latest ]] && publication_version="0.0.0"
		mkdir -p "$DATA_DIR/locks" || exit 1
		acquire_activation_lock "$publication_version" "$publication_lock" || exit 1
		publication_owner="$ACTIVATION_LOCK_OWNER_ID"
		trap 'release_activation_lock "$publication_lock" "$publication_owner" 2>/dev/null || true' EXIT
	fi
	info "Installing $KUNAI_PACKAGE with bun..."
	if [[ "$resolved" == latest ]]; then
		run bun install -g "$KUNAI_PACKAGE"
	else
		run bun install -g "${KUNAI_PACKAGE}@${resolved}"
	fi
	resolved="$(finalize_package_active_version bun "$resolved")" || exit 1
	if [[ "$DRY" == 1 ]]; then launcher="kunai"; else launcher="$(resolve_owned_package_launcher bun)" || exit 1; fi
	write_manifest bun-global "${resolved}" "$launcher"
	[[ "$DRY" == 1 ]] || release_activation_lock "$publication_lock" "$publication_owner"
	[[ "$DRY" == 1 ]] || trap - EXIT
	[[ "$DRY" == 1 ]] || path_hint "$(dirname "$launcher")"
}

install_source() {
	local source_path data_path config_path cache_path resolved launcher publication_lock="$DATA_DIR/locks/activation.lock" publication_owner publication_version
	if [[ "$VERSION" != latest ]]; then
		resolved="$(normalize_requested_version "$VERSION")" || {
			err "Invalid version: $VERSION (expected exact major.minor.patch)."
			exit 1
		}
	else
		resolved="latest"
	fi
	source_path="$(canonical_path "$SOURCE_DIR")" || {
		err "Unable to resolve source checkout path: $SOURCE_DIR"
		exit 1
	}
	data_path="$(canonical_path "$DATA_DIR")" || exit 1
	config_path="$(canonical_path "$CONFIG_DIR")" || exit 1
	cache_path="$(canonical_path "$CACHE_DIR")" || exit 1
	if [[ "$source_path" == "$data_path" || "$source_path" == "$config_path" || "$source_path" == "$cache_path" ]]; then
		err "Source checkout path must not equal Kunai data, config, or cache paths."
		exit 1
	fi
	if [[ "$DRY" == 0 ]]; then
		publication_version="$resolved"
		[[ "$publication_version" == latest ]] && publication_version="0.0.0"
		mkdir -p "$DATA_DIR/locks" || exit 1
		acquire_activation_lock "$publication_version" "$publication_lock" || exit 1
		publication_owner="$ACTIVATION_LOCK_OWNER_ID"
		trap 'release_activation_lock "$publication_lock" "$publication_owner" 2>/dev/null || true' EXIT
	fi

	require git
	ensure_bun
	info "Cloning Kunai into $SOURCE_DIR..."

	if [[ -d "$SOURCE_DIR/.git" ]]; then
		run git -C "$SOURCE_DIR" pull --ff-only
	elif [[ -e "$SOURCE_DIR" ]]; then
		err "Refusing to replace existing non-checkout path: $SOURCE_DIR"
		exit 1
	else
		run mkdir -p "$(dirname "$SOURCE_DIR")"
		run git clone --depth 1 "$KUNAI_REPO" "$SOURCE_DIR"
	fi
	if [[ "$DRY" == 1 ]]; then
		info "[dry-run] would run in $SOURCE_DIR: bun install && bun run build && bun run link:global"
	else
		(cd "$SOURCE_DIR" && bun install && bun run build && bun run link:global)
	fi
	resolved="$(finalize_package_active_version source "$resolved")" || exit 1
	if [[ "$DRY" == 1 ]]; then launcher="kunai"; else launcher="$(resolve_owned_package_launcher source)" || exit 1; fi
	write_manifest source "$resolved" "$launcher"
	[[ "$DRY" == 1 ]] || release_activation_lock "$publication_lock" "$publication_owner"
	[[ "$DRY" == 1 ]] || trap - EXIT
	[[ "$DRY" == 1 ]] || path_hint "$(dirname "$launcher")"
}

# The exact command that installs the named packages on this machine.
#
# Returns a string rather than running anything, so the prompt can show the user
# precisely what they are agreeing to and the decline path can print the same
# text. Empty means no supported manager was found.
dependency_install_command() {
	local pkgs="$*"
	if have brew; then
		printf 'brew install %s' "$pkgs"
	elif have port; then
		printf 'sudo port install %s' "$pkgs"
	elif have pacman; then
		printf 'sudo pacman -S --needed %s' "$pkgs"
	elif have apt-get; then
		printf 'sudo apt-get install %s' "$pkgs"
	elif have dnf; then
		printf 'sudo dnf install %s' "$pkgs"
	elif have zypper; then
		printf 'sudo zypper install %s' "$pkgs"
	elif have apk; then
		printf 'sudo apk add %s' "$pkgs"
	fi
}

print_android_player_guidance() {
	[[ "$HOST_OS" == android ]] || return 0
	info "Android playback opens qualified direct streams in VLC or mpv-android."
	info "Install VLC (org.videolan.vlc), mpv-android (is.xyz.mpv), or use the Android chooser."
	if ! have termux-am && ! have am && ! have termux-open && ! have termux-open-url; then
		warn "No Android intent launcher found. Run 'pkg install termux-am' (it provides am)."
	fi
}

# VLC is a player too: `--player auto` plays there when mpv is absent, so a
# VLC-only machine must not be told that nothing can play. The app-bundle paths
# mirror the CLI's own discovery; a drag-installed VLC.app is not on PATH.
have_vlc() {
	have vlc && return 0
	# Only macOS discovers the app bundle; elsewhere a shared home's VLC.app
	# is not a player the CLI can launch.
	[[ "${HOST_OS:-}" == "darwin" ]] || return 1
	[[ -x /Applications/VLC.app/Contents/MacOS/VLC ]] ||
		[[ -x "${HOME:-}/Applications/VLC.app/Contents/MacOS/VLC" ]]
}

# Which of the optional dependencies this machine is actually missing.
#
# Checked before anything is offered: the previous flow prompted — and
# sudo-installed — even when mpv was already present.
missing_dependencies() {
	local missing=()
	have mpv || missing+=(mpv)
	have yt-dlp || missing+=(yt-dlp)
	# `printf '%s\n'` with no arguments still emits one empty line, which a
	# line-reader would treat as a single blank dependency.
	[[ "${#missing[@]}" -eq 0 ]] && return 0
	printf '%s\n' "${missing[@]}"
}

needs_alpine_runtime() {
	[[ "$METHOD" == binary ]] && have apk && detect_musl || return 1
	! apk info -e libstdc++ >/dev/null 2>&1 || ! apk info -e libgcc >/dev/null 2>&1
}

# Offer the missing dependencies, and never escalate without a deliberate yes.
#
# This used to run `sudo pacman -S --noconfirm` / `sudo apt-get install -y` off a
# prompt that defaulted to yes. A script piped from the internet became root and
# installed packages without the user, or the package manager, confirming
# anything. Three rules now hold:
#
#   - the exact command is shown with a verb that matches the next step
#     ("This will run" on a TTY prompt; "Run this to install them" otherwise),
#     and printed again if declined, so nothing is hidden either way;
#   - the prompt defaults to no, because Enter must never escalate;
#   - `--yes` covers this installer, not a system package manager, and a run
#     with no terminal prints instead of installing.
#
# `--noconfirm` / `-y` are gone from the commands as well: on the accepted path
# the package manager gets to confirm too, so there are two gates rather than
# none.
install_optional_deps() {
	[[ "$SKIP_DEPS" == 1 ]] && return 0
	# Android players are Android apps, not package-manager installs.
	# HOST_OS is set at script start; the default keeps eval'd function tests safe.
	[[ "${HOST_OS:-linux}" == android ]] && return 0

	local command line
	# `local -a missing=()` is the bash 3.2 + `set -u` form: a bare
	# `local -a missing` stays unbound, so `${#missing[@]}` aborts when
	# nothing is missing — the already-installed path macOS would hit next.
	local -a missing=("$@")
	# `mapfile` is bash 4+; macOS ships 3.2 as /bin/bash. Read line-by-line.
	while IFS= read -r line || [[ -n "$line" ]]; do
		[[ -n "$line" ]] && missing+=("$line")
	done < <(missing_dependencies)
	if [[ "${#missing[@]}" -eq 0 ]]; then
		info "mpv and yt-dlp are already installed."
		return 0
	fi

	printf '\n'
	if [[ " ${missing[*]} " == *" libstdc++ "* || " ${missing[*]} " == *" libgcc "* ]]; then
		warn "The Alpine native binary needs the libstdc++ and libgcc runtime packages."
	fi
	if [[ " ${missing[*]} " == *" mpv "* ]]; then
		if have_vlc; then
			info "mpv is not installed — with the default player setting (auto), Kunai will play in VLC. mpv is optional."
		else
			warn "No video player found — Kunai needs mpv or VLC to play anything."
		fi
	fi
	if [[ " ${missing[*]} " == *" yt-dlp "* ]]; then
		warn "yt-dlp is not installed — YouTube playback and downloads need it."
	fi

	command="$(dependency_install_command "${missing[@]}")"
	if [[ -z "$command" ]]; then
		info "No supported package manager found. Install manually: ${missing[*]}"
		info "mpv: https://mpv.io/installation/"
		return 0
	fi

	# `--yes` is consent to install Kunai, not consent to become root. A
	# non-interactive run takes the same path, so `curl … | bash` in a container
	# reports what is missing instead of quietly acquiring system packages.
	# `--dry-run` prints the same way, matching install.ps1's -DryRun path.
	#
	# Print the command once, with a verb that matches whether this process will
	# run it. "This will run" before the TTY check made piped installs look like
	# they were about to escalate, then print the same command again as homework.
	if [[ "$YES" == 1 || "$DRY" == 1 ]] || ! : 2>/dev/null </dev/tty; then
		info "Run this to install them:"
		printf '    %s\n' "$command"
		return 0
	fi

	printf '\n  This will run:\n    %s\n\n' "$command"

	local reply=""
	if ! read -r -p "Run it now? [y/N] " reply </dev/tty; then
		reply=""
	fi
	if [[ "$reply" =~ ^([yY]|[yY][eE][sS])$ ]]; then
		# Word splitting is deliberate: the command is built from this script's
		# own literals, never from anything a user or a server supplied.
		# shellcheck disable=SC2086
		run $command
		return 0
	fi

	info "Skipped. Install them later with:"
	printf '    %s\n' "$command"
}

usage() {
	# Print the leading comment block by content, not by line number: a
	# hardcoded range silently truncates the help text the moment a line is
	# added above it. Under `curl | bash -s -- --help`, $0 and BASH_SOURCE are
	# `bash`, not the script — fall back to the flag list instead of sed's
	# "can't read" error.
	local self="${BASH_SOURCE[0]:-$0}"
	if [[ -f "$self" ]] && grep -qm1 '^# Kunai installer' "$self" 2>/dev/null; then
		sed -n '2,/^$/p' "$self" | sed 's/^#\s\{0,1\}//'
	else
		cat <<-'EOF'
			Kunai installer — binary-first, channel-aware, cross-platform.

			Usage:
			  curl -fsSL https://kunai.kitsunekode.in/install.sh | bash
			  ./install.sh [--method binary|npm|bun|source] [--version X.Y.Z] [--yes] [--dry-run]
			               [--skip-deps] [--skip-path-update]

			Environment fallbacks: KUNAI_INSTALL_METHOD, KUNAI_INSTALL_VERSION,
			KUNAI_INSTALL_YES, KUNAI_INSTALL_DRY_RUN, KUNAI_SKIP_DEPS,
			KUNAI_SKIP_PATH_UPDATE, KUNAI_INSTALL_ALLOW_ROOT.
		EOF
	fi
}

# The first run can start here, before anyone has to find a new window. Only
# someone at the keyboard is asked: --yes, CI and a pipe never open an app.
offer_to_open() {
	local launcher="$BIN_DIR/kunai" reply=""
	[[ "$METHOD" == binary ]] || launcher="$(command -v kunai 2>/dev/null || true)"
	[[ "$YES" != 1 && -z "${CI:-}" && -t 1 && -x "$launcher" ]] || return 0
	: 2>/dev/null </dev/tty || return 0
	printf '\n'
	read -r -p "Open Kunai now? [Y/n] " reply </dev/tty || return 0
	[[ -z "$reply" || "$reply" =~ ^([yY]|[yY][eE][sS])$ ]] || return 0
	# The install is finished whatever happens in there.
	"$launcher" </dev/tty || true
}

main() {
	while [[ $# -gt 0 ]]; do
		case "$1" in
		--method)
			METHOD="${2:-}"
			shift 2
			;;
		--version)
			VERSION="${2:-}"
			shift 2
			;;
		--yes)
			YES=1
			shift
			;;
		--dry-run)
			DRY=1
			shift
			;;
		--skip-deps)
			SKIP_DEPS=1
			shift
			;;
		--skip-path-update)
			SKIP_PATH_UPDATE=1
			shift
			;;
		-h | --help)
			usage
			exit 0
			;;
		*)
			err "Unknown option: $1"
			usage
			exit 1
			;;
		esac
	done

	# Reject non-canonical pinned versions before any install side effects.
	if [[ "$VERSION" != latest ]]; then
		normalize_requested_version "$VERSION" >/dev/null || {
			err "Invalid version: $VERSION (expected exact major.minor.patch)."
			exit 1
		}
	fi

	# Running as root lands Kunai in the wrong profile: sudo resolves the
	# directories to /root (or root-owns the user's dirs when sudo preserves
	# $HOME), and the user never gets `kunai` on PATH — with no error anywhere.
	# Containers and deliberate system installs opt in via
	# KUNAI_INSTALL_ALLOW_ROOT; a root --dry-run still prints the plan.
	if [[ "$DRY" != 1 ]] && [[ "$(id -u)" == "0" ]]; then
		case "${KUNAI_INSTALL_ALLOW_ROOT:-}" in
		1 | true | TRUE | yes | YES | y | Y) ;;
		*)
			err "Refusing to install as root — Kunai would land in /root and your user never gets it on PATH."
			info "Re-run without sudo as the user who will run kunai, or set KUNAI_INSTALL_ALLOW_ROOT=1 for a container/system install."
			exit 1
			;;
		esac
	fi

	# A dedicated profile only supports the binary method: npm/bun install
	# account-wide and source builds outside the profile layout.
	if [[ -n "$PROFILE_DIR" && "$METHOD" != binary ]]; then
		fail_profile "only supports --method binary; unset KUNAI_CONFIG_DIR for --method $METHOD"
	fi

	# Filesystem protection runs before any install side effect; a real
	# install also claims the profile root.
	if [[ "$DRY" == 1 ]]; then
		check_profile_filesystem
	else
		claim_profile_root
	fi

	greet "Kunai installer" "Films, series, anime and YouTube in your terminal"
	[[ "$DRY" == 1 ]] && info "Dry run: no install commands will be executed."

	local deps_offered=0
	if [[ "$SKIP_DEPS" != 1 ]] && needs_alpine_runtime; then
		install_optional_deps libstdc++ libgcc
		deps_offered=1
	fi
	case "$METHOD" in
	binary) install_binary ;;
	npm) install_npm ;;
	bun) install_bun ;;
	source) install_source ;;
	*)
		err "Unknown method: $METHOD (use binary|npm|bun|source)"
		exit 1
		;;
	esac

	print_android_player_guidance
	if [[ "$deps_offered" == 0 ]]; then install_optional_deps; fi
	if [[ "$DRY" == 1 ]]; then
		bold "Dry run complete."
		return
	fi

	if [[ -n "$PROFILE_DIR" ]]; then
		local _q
		bold "Done."
		printf -v _q '%q' "$BIN_DIR/kunai"
		printf 'This install belongs to the profile at %s.\nInvoke its profile launcher directly, e.g.:\n' "$PROFILE_DIR"
		printf '  %s -S "Frieren" -a\n\n' "$_q"
		printf 'Update any time:  %s upgrade\n' "$_q"
		printf 'Remove:           %s uninstall\n' "$_q"
		return
	fi

	# The last lines are the first instruction a new user reads.
	printf '\n'
	bold "Done. Type kunai to start."
	if [[ -n "$ACTIVATE_WITH" ]]; then
		printf '  In this window, run this first: source %s\n' "$(short_path "$ACTIVATE_WITH")"
	fi
	cat <<-'EOF'

		  kunai -q -S "Dune"     find a film and play it
		  kunai upgrade          get the newest version
		  kunai uninstall        remove it
	EOF
	offer_to_open
}

main "$@"
