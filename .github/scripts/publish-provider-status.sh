#!/usr/bin/env bash
# Publish the observed status to the `published` branch, never over a newer one.
set -euo pipefail

: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY must name the repository}"
readonly asset='provider-status.json'
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(git rev-parse --show-toplevel)"
work="$(mktemp -d "${TMPDIR:-/tmp}/kunai-status-publish.XXXXXX")"
trap 'rm -rf "$work"' EXIT

cp "$repo_root/apps/docs/lib/generated-provider-status.json" "$work/$asset"
jq -e '.schemaVersion == 1 and
  (.providers | type == "array" and length > 0) and
  (.generatedAt | type == "string" and
    test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z$"))' \
  "$work/$asset" >/dev/null

# Dates in this form sort as text. The branch refuses the older of two files.
PUBLISH_NEWEST_BY='.generatedAt' "$here/publish-files.sh" 'Source status' "$work/$asset"
