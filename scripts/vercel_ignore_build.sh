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
#
# Main compares with VERCEL_GIT_PREVIOUS_SHA (the last successful deployment
# of the branch), never with HEAD^ or the commit message: when a merge's
# build is cancelled by the push that follows it, the next run still sees the
# merge's changes and builds them. Anything uncertain builds.
set -u

build() { echo "build: $1"; exit 1; }
skip() { echo "skip: $1"; exit 0; }

if [ "${VERCEL_ENV:-}" != "production" ]; then
  case "${VERCEL_GIT_COMMIT_MESSAGE:-}" in
    *"[preview]"*) build "preview requested in the commit message" ;;
    *) skip "previews are opt-in; put [preview] in the commit message" ;;
  esac
fi

previous="${VERCEL_GIT_PREVIOUS_SHA:-}"
[ -n "$previous" ] || build "no earlier deployment to compare with"
# Vercel clones the last 10 commits only, so an older one can be missing.
git cat-file -e "${previous}^{commit}" 2>/dev/null ||
  build "last deployed commit is outside the shallow clone"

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
  build "the demo's code changed since ${previous}"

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
  [ -n "$after" ] && [ "$before" = "$after" ] || build "$file changed beyond its version"
done

skip "nothing the demo runs changed since ${previous}"
