#!/usr/bin/env bash
# Checks the program from `npm run build:binary` against the npm package: both have to read the same projects in the same
# way, whatever settings files are in the folder they scan. Pass a command to check that instead, such as depradar-cli
# once its wheel is installed.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
program=${1:-$root/release/depradar-linux-x64/depradar}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/repo/apps"
cp -r "$root/tests/fixtures/lockfiles/workspaces/pnpm@10.34.9" "$work/repo/apps/web"
cp -r "$root/tests/fixtures/lockfiles/basic/yarn@4.18.1" "$work/repo/apps/admin"
cp -r "$root/tests/fixtures/lockfiles/basic/bun@1.4.4" "$work/repo/apps/docs"
cp -r "$root/tests/fixtures/python/uv" "$work/repo/api"
cp -r "$root/tests/fixtures/python/compiled" "$work/repo/worker"

# Bun loads these by default. The program must not, because a scanned repository could change or take over the scan.
echo 'DEPRADAR_BRANCH=from-dotenv' > "$work/repo/.env"
echo 'preload = ["./preload.ts"]' > "$work/repo/bunfig.toml"
echo 'console.log("Code from the scanned folder ran")' > "$work/repo/preload.ts"

cd "$work/repo"
for branch in main ''; do
  # Without a branch the scan has to stop, not take the one in .env
  args=(scan --dry-run --fail-on-error --repository acme/shop ${branch:+--branch "$branch"})
  expected=0 actual=0
  env -u CI -u GITHUB_ACTIONS node "$root/dist/cli.js" "${args[@]}" > "$work/npm.txt" 2>&1 || expected=$?
  # An almost empty environment, so nothing can come from a Node.js that happens to be installed
  env -i HOME="$HOME" PATH=/usr/bin:/bin "$program" "${args[@]}" > "$work/program.txt" 2>&1 || actual=$?
  diff "$work/npm.txt" "$work/program.txt"
  if [[ $actual != "$expected" ]]; then
    echo "Exit code $actual, but the npm package's is $expected"
    exit 1
  fi
done
grep -q 'apps/web' "$work/npm.txt" && { echo 'The scan without a branch should have stopped'; exit 1; }
echo "The program reads projects as the npm package does ($("$program" --version))"
