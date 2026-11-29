#!/usr/bin/env bash
# Build the web UI for the release pipeline (docs/RELEASING.md), which calls
# `bash scripts/build-ui.sh ui` and then expects ui/dist/index.html.
# Unlike Marcarr, package.json and the lockfile are at the repo root, the npm
# script is build:ui, and ui/vite.config.js decides the output (ui/dist).
set -euo pipefail
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"
UI=${1:-ui}
echo "Building the web UI"
npm ci --no-audit --no-fund
npm run build:ui
test -f "$UI/dist/index.html"
