#!/usr/bin/env bash
# Publish the observed status as a file on the `provider-status` release.
#
# It used to be a daily commit to main. Main now takes changes only through pull
# requests, so every one of those pushes was refused. A release asset needs no
# commit, triggers no build, and is how the signed hotfix manifest ships too.
set -euo pipefail

: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY must name the repository}"
readonly tag='provider-status'
readonly asset='provider-status.json'
repo_root="$(git rev-parse --show-toplevel)"
work="$(mktemp -d "${TMPDIR:-/tmp}/kunai-status-publish.XXXXXX")"
trap 'rm -rf "$work"' EXIT

cp "$repo_root/apps/docs/lib/generated-provider-status.json" "$work/$asset"
jq -e '.schemaVersion == 1 and
  (.providers | type == "array" and length > 0) and
  (.generatedAt | type == "string" and
    test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z$"))' \
  "$work/$asset" >/dev/null
observed_at="$(jq -r '.generatedAt' "$work/$asset")"

if ! gh release view "$tag" --repo "$GITHUB_REPOSITORY" >/dev/null 2>&1; then
  gh release create "$tag" --repo "$GITHUB_REPOSITORY" --prerelease --latest=false \
    --title 'Source status' --notes 'Data for the status page, replaced daily. Not a Kunai version.'
fi

mkdir "$work/published"
if gh release download "$tag" --repo "$GITHUB_REPOSITORY" --pattern "$asset" \
  --dir "$work/published" 2>/dev/null &&
  jq -e --arg observed_at "$observed_at" '.generatedAt >= $observed_at' \
    "$work/published/$asset" >/dev/null 2>&1; then
  echo 'this observation, or a newer one, is already published'
  exit 0
fi

gh release upload "$tag" "$work/$asset" --repo "$GITHUB_REPOSITORY" --clobber
