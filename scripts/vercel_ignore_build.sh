#!/usr/bin/env bash
# Vercel "Ignored Build Step" (vercel.json -> ignoreCommand).
#
# Exit 0 = skip this deployment, exit 1 = build it (Vercel's convention).
#
# Every version Vercel deploys is a fresh copy of the demo that pays its own
# cold start and recomputes every page the first time it is opened, out of
# the free plan's 4 CPU-hours a month. So only build what is worth opening:
#
#   * previews  - only when the commit message contains "[preview]".
#   * main      - only when something the demo runs changed since the last
#                 version that deployed. A version bump, docs, tests or CI
#                 change skips.
#               - and at most once in MIN_HOURS_BETWEEN_DEPLOYS. A change
#                 that arrives sooner waits, and goes out with the first
#                 push after that. Every kept version also holds its own
#                 copy of the function (about 55 MB of the plan's 10 GB).
#
# Main compares with VERCEL_GIT_PREVIOUS_SHA (the last successful deployment
# of the branch), never with HEAD^ or the commit message: when a merge's
# build is cancelled by the push that follows it, the next run still sees the
# merge's changes and builds them. Anything uncertain builds.
set -u

MIN_HOURS_BETWEEN_DEPLOYS="${MIN_HOURS_BETWEEN_DEPLOYS:-24}"

build() { echo "build: $1"; exit 1; }
skip() { echo "skip: $1"; exit 0; }

# The last deployed commit, fetched on its own when the clone lacks it.
have_previous() {
  git cat-file -e "${previous}^{commit}" 2>/dev/null && return 0
  local remote remotes=(origin)
  if [ -n "${VERCEL_GIT_REPO_OWNER:-}" ] && [ -n "${VERCEL_GIT_REPO_SLUG:-}" ]; then
    remotes+=("https://github.com/${VERCEL_GIT_REPO_OWNER}/${VERCEL_GIT_REPO_SLUG}.git")
  fi
  for remote in "${remotes[@]}"; do
    GIT_TERMINAL_PROMPT=0 GIT_HTTP_LOW_SPEED_LIMIT=1000 GIT_HTTP_LOW_SPEED_TIME=20 \
      git fetch --quiet --depth=1 "$remote" "$previous" 2>/dev/null
    git cat-file -e "${previous}^{commit}" 2>/dev/null && return 0
  done
  return 1
}

# A commit reaches Vercel as it is pushed, so the last deployed commit's own
# date is when the demo last deployed.
build_unless_too_soon() {
  local deployed_at hours
  deployed_at="$(git show -s --format=%ct "$previous" 2>/dev/null)"
  [ -n "$deployed_at" ] || build "$1"
  hours=$((($(date +%s) - deployed_at) / 3600))
  [ "$hours" -ge "$MIN_HOURS_BETWEEN_DEPLOYS" ] && build "$1"
  skip "$1, but the demo deployed ${hours}h ago; it waits for the first push after ${MIN_HOURS_BETWEEN_DEPLOYS}h"
}

if [ "${VERCEL_ENV:-}" != "production" ]; then
  case "${VERCEL_GIT_COMMIT_MESSAGE:-}" in
    *"[preview]"*) build "preview requested in the commit message" ;;
    *) skip "previews are opt-in; put [preview] in the commit message" ;;
  esac
fi

previous="${VERCEL_GIT_PREVIOUS_SHA:-}"
[ -n "$previous" ] || build "no earlier deployment to compare with"
# Vercel clones the last 10 commits only, so an older one can be missing.
have_previous || build "last deployed commit is missing and could not be fetched"

# What the demo is made of. frontend/package*.json are judged separately: a
# version bump rewrites their "version" and nothing else.
git diff --quiet "$previous" HEAD -- \
  index.py requirements.txt vercel.json backend \
  scripts/vercel_ignore_build.sh \
  frontend/src frontend/public frontend/index.html \
  frontend/vite.config.ts frontend/tsconfig.json \
  frontend/tsconfig.app.json frontend/tsconfig.node.json \
  ':(exclude,glob)frontend/src/**/*.test.ts' \
  ':(exclude,glob)frontend/src/**/*.test.tsx' ||
  build_unless_too_soon "the demo's code changed since ${previous}"

# Drop the app's own version (package.json "version", and the lockfile's two
# copies of it), then compare what is left.
without_app_version() {
  git show "$1:$2" 2>/dev/null | node -e '
    const json = JSON.parse(require("fs").readFileSync(0, "utf8"));
    delete json.version;
    if (json.packages && json.packages[""]) delete json.packages[""].version;
    process.stdout.write(JSON.stringify(json));
  ' 2>/dev/null
}
for file in frontend/package.json frontend/package-lock.json; do
  before="$(without_app_version "$previous" "$file")"
  after="$(without_app_version HEAD "$file")"
  [ -n "$after" ] && [ "$before" = "$after" ] ||
    build_unless_too_soon "$file changed beyond its version"
done

skip "nothing the demo runs changed since ${previous}"
