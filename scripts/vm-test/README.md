# Pre-release VM test

Runs the real packaged app (Linux build, same code and resources as the Windows and Mac installers) in a virtual display and clicks through it with Playwright's Electron support.

    bash scripts/vm-test/run.sh [output-dir]

It type-checks, runs the unit tests, builds, packs `dist/linux-unpacked`, then runs `e2e.cjs` under `xvfb-run`. Screenshots and `results.json` land in the output directory. Exit code is non-zero when any step fails.

Covers: launch, update dialog, add project, agents and conversations, photo attach / paste / remove / limit / send, Tile menu layouts and animation, window swap, edge and corner resize, maximize, Show in folder (OS calls are intercepted), drag-in files, notes rename and delete, close and restart (layout persists).

Needs Node 22, `xvfb`, and Playwright installed globally (or set `PLAYWRIGHT_FROM` to a folder holding `node_modules/playwright`). It does not reach real providers: an offline send is expected to say "Could not reach Kimi".
