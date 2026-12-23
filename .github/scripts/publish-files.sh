#!/usr/bin/env bash
# Put files on the `published` branch, where installed apps and the website read them.
#
#   publish-files.sh "<what changed>" <file>...
#
# They used to be assets of a release. The repository locks its releases, which
# keeps the app's own downloads honest and makes a release useless for a file
# that is replaced every day. The branch shares no history with main, so
# publishing starts no build and needs no pull request.
#
# With PUBLISH_NEWEST_BY set to a jq path, the first file is only published over
# one whose value at that path is lower.
set -euo pipefail

: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY must name the repository}"
readonly message="${1:?say what is being published}"
shift
readonly branch='published'
readonly keep_packs=5
remote="${PUBLISH_REMOTE:-https://github.com/$GITHUB_REPOSITORY.git}"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/kunai-publish.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT
in_work() { git -C "$work" "$@"; }
if [ -n "${GH_TOKEN:-}" ]; then
  # Through the environment, so the token is in no file and no argument list.
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0='http.https://github.com/.extraheader'
  GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')"
  export GIT_CONFIG_VALUE_0
fi

for attempt in 1 2 3; do
  # A new copy each time, so nothing from a refused push looks published.
  work="$scratch/$attempt"
  git init --quiet "$work"
  in_work remote add origin "$remote"
  in_work config user.name 'github-actions[bot]'
  in_work config user.email '41898282+github-actions[bot]@users.noreply.github.com'
  in_work config commit.gpgsign false

  if in_work ls-remote --exit-code --heads origin "$branch" >/dev/null; then
    in_work fetch --quiet --depth 1 origin "$branch"
    in_work checkout --quiet --force -B "$branch" FETCH_HEAD
  elif [ $? -eq 2 ]; then
    in_work checkout --quiet --orphan "$branch"
  else
    echo 'could not read the published branch' >&2
    exit 1
  fi

  if [ -n "${PUBLISH_NEWEST_BY:-}" ] && [ -f "$work/$(basename "$1")" ] &&
    jq -ne --slurpfile new "$1" --slurpfile old "$work/$(basename "$1")" \
      "(\$old[0] | $PUBLISH_NEWEST_BY) >= (\$new[0] | $PUBLISH_NEWEST_BY)" >/dev/null 2>&1; then
    echo 'this one, or a newer one, is already published'
    exit 0
  fi
  cp "$@" "$work/"
  printf '%s\n' 'Files that installed copies of Kunai and its website read.' \
    'Written by .github/scripts/publish-files.sh on main. Do not edit.' >"$work/README.md"
  # Vercel builds every branch it is not told to leave alone.
  mkdir -p "$work/apps/docs"
  printf '{ "git": { "deploymentEnabled": false } }\n' | tee "$work/vercel.json" >"$work/apps/docs/vercel.json"
  # An app that read the older manifest a moment ago still asks for its pack.
  find "$work" -maxdepth 1 -name 'sources-*.js.gz' | sort -r | tail -n "+$((keep_packs + 1))" |
    while read -r old; do rm "$old"; done

  in_work add --all
  if in_work diff --cached --quiet; then
    echo 'already published'
    exit 0
  fi
  in_work commit --quiet --message "$message"
  if in_work push --quiet origin "$branch"; then
    for file in "$@"; do
      curl --silent --max-time 10 --output /dev/null \
        "https://purge.jsdelivr.net/gh/$GITHUB_REPOSITORY@$branch/$(basename "$file")" || true
    done
    exit 0
  fi
  echo "someone else published first (attempt $attempt)" >&2
done
exit 1
