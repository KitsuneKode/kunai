#!/usr/bin/env bash
# Vercel reads each project's configuration from the branch being pushed.
# Update branches have no app sources. Disable builds in every project root.
set -euo pipefail
target="${1:?expected the update checkout}"
source_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
for config in vercel.json "$source_root"/apps/*/vercel.json; do
  path="${config#"$source_root"/}"
  mkdir -p "$target/$(dirname "$path")"
  printf '{ "git": { "deploymentEnabled": false } }\n' >"$target/$path"
  git -C "$target" add -- "$path"
done
