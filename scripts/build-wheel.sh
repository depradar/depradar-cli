#!/usr/bin/env bash
# Builds the Python package into release/. Without arguments that is the launcher and its source. With the folder that
# `npm run build:binary` writes, it is the wheel for Linux x64 with that program in it.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
options=()
if [[ $# -gt 0 ]]; then
  DEPRADAR_PROGRAM_DIR=$(cd "$1" && pwd)
  export DEPRADAR_PROGRAM_DIR
  options=(--wheel)
fi
pipx run --spec uv==0.14.0 uv build "$root/python" "${options[@]}" --out-dir "$root/release"
