#!/usr/bin/env bash
# Fails if any non-merge commit in BASE..HEAD lacks a Signed-off-by line matching its author email.
# Usage: scripts/check-dco.sh <base-sha> <head-sha>
set -euo pipefail

base="$1"
head="$2"
failed=0

for sha in $(git rev-list --no-merges "$base..$head"); do
  author_email=$(git log -1 --format='%ae' "$sha")
  if git log -1 --format='%(trailers:key=Signed-off-by,valueonly)' "$sha" \
    | grep -qiF "<$author_email>"; then
    echo "ok      $(git log -1 --format='%h %s' "$sha")"
  else
    echo "MISSING $(git log -1 --format='%h %s' "$sha") (author: $author_email)"
    failed=1
  fi
done

if [ "$failed" -ne 0 ]; then
  echo
  echo "Some commits are missing a DCO sign-off matching their author email."
  echo "See CONTRIBUTING.md#fixing-a-missing-sign-off for how to add one."
  exit 1
fi
