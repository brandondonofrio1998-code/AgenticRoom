#!/usr/bin/env bash
# Pre-release test in a virtual display: builds the app, packs a Linux build and drives it end to end.
# Run from the repo root:  bash scripts/vm-test/run.sh [output-dir]
# Needs: Node 22, xvfb (apt install xvfb), and Playwright installed globally (or PLAYWRIGHT_FROM=<dir with node_modules>).
set -euo pipefail
OUT="${1:-vm-test-out}"
npm ci
npx tsc --noEmit
npm test
npx next build
[ -d node_modules/electron/dist ] || node node_modules/electron/install.js
node scripts/fetch-node.mjs
rm -rf dist/linux-unpacked
npx electron-builder --linux dir --x64 --publish never -c.compression=store
mkdir -p dist/linux-unpacked/resources/node && cp "$(command -v node)" dist/linux-unpacked/resources/node/node
xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/vm-test/e2e.cjs "$PWD/dist/linux-unpacked/agenticroom" "$OUT"
