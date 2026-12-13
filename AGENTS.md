# Working on AgenticRoom

AgenticRoom is a free, local, single-person workspace for running AI agents side by side. It is not a paid service: no accounts, payment, or plugin store. Read `README.md` first.

## Stack

- Next.js 15 App Router, React 19, TypeScript, Tailwind 4, shadcn/ui.
- Fonts: Share Tech Mono for titles, JetBrains Mono for body. Square corners, dark phosphor field. Color themes `phosphor`, `amber`, `paper`, `signal` live in `app/globals.css`; whole-look themes `glass`, `material`, `aero`, `handheld`, `classic`, `tiling`, `yosemite` live in `app/themes.css` (CSS only, no logos or font files). All are chosen in Settings and listed in `THEME_IDS` (`lib/types.ts`).
- Desktop: Electron (`desktop/main.mjs`) starts the Next standalone server from the app's resources and keeps the vault in the app-data folder.

## Commands

```bash
npm install
npm run dev            # http://127.0.0.1:3847
npm test
npx eslint
npm run pack:desktop   # unsigned Windows setup .exe and Mac .dmg files in dist/
npm run release        # needs GH_TOKEN; uploads dist/ to a new GitHub release
```

`dependencies` in `package.json` holds only what the Electron window loads (`electron-updater`). Next bundles the web app's packages into the standalone server, so they live in `devDependencies`. Add new web packages there.

## Releases and updates

- Releases publish themselves. `.github/workflows/release.yml` runs on every push to main: when `v<version>` from `package.json` has no release yet, it tests, runs `npm run pack:desktop` (with the packaged-server check), and publishes the release with `release-notes/<version>.md`. To ship: bump the version in `package.json`, `package-lock.json`, and `lib/version.ts`, add the notes file, and merge.

- The version lives in `package.json` and `lib/version.ts`. A test checks that they match. Release tags are `v<version>`.
- `desktop/updates.mjs` uses electron-updater on Windows, reading `latest.yml` from the release. The Linux AppImage uses it too (`latest-linux.yml`, `latest-linux-arm64.yml`); deb, rpm, pacman and tar.gz installs only get a notice with a link to the release page. The Mac builds are unsigned, so they cannot replace themselves; the Mac app offers the matching `.dmg` instead.
- `lib/updates.ts` powers the in-app Updates dialog from the latest GitHub release.

## Layout

- `components/host/` holds the workspace UI, settings, and accounts. `desk.tsx` is the floating-window layer; the snapping and tiling math is in `lib/windows.ts` and is unit tested.
- `app/api/` holds the route handlers: state, chats, agent, accounts, settings, terminal, updates, vault.
- `lib/vault.ts` reads and writes the vault. First run copies `seed/vault` (one empty workspace, default settings) to `data/vault`, or to `HOST_VAULT` when set. Keep file paths inside the vault through `lib/paths.ts`. `removeSampleContent` clears the pre-0.2.3 Northline sample from an older vault once, recorded as `seed: 2` in `meta.json`.
- Projects: `projects/<id>/project.json` in the vault. A project with `path` is a folder elsewhere on the computer (added with Choose folder or a typed path); `projectRoot()` resolves either kind. Removing a project never deletes a folder outside the vault.
- `lib/agent/` holds the local worker. It edits `site/index.html` in a project when there is one; the planner tests use `tests/fixtures/northline.html`.
- `desktop/preload.cjs` exposes `window.agenticroom.chooseFolder()` to the page; `desktop/main.mjs` answers it with the system folder dialog, only for pages from its own server.
- `lib/relay.ts` holds the hand-off and "work together" prompts (unit tested). Pairing is `chat.partner`, set mutually by `POST /api/chats {partner}`; the relay loop itself runs in `workspace.tsx` `send`, capped by `MAX_HOPS`, stopped by DONE or Stop. `shown` on `/api/agent` is what the window displays when the prompt carries instructions the person did not type.
- `lib/accounts/` holds sign-in and usage for Claude Code, Codex, ChatGPT, Grok, Gemini, Deepseek, Kimi, and Cursor.
- `lib/agent/cli.ts` runs Claude Code (`claude -p --output-format stream-json`) and Codex (`codex exec --json`) as child processes and turns their JSON lines into steps and text (`parseClaudeLine`, `parseCodexLine`, both unit tested). The prompt always goes through stdin, never the command line. `lib/agent/cli-run.ts` writes a live assistant message into the chat as events arrive (`live: true`, chat `status: "working"`), keeps the tool's session id in `chat.session` so a follow-up resumes it, and supports stopping (`DELETE /api/agent`). `lib/terminal.ts` finds the tools in the usual install folders, because a desktop app does not get a terminal's PATH.
- `lib/connectors/` holds connectors: MCP servers that Claude Code and Codex can use. `catalog.ts` lists the ready-made ones (GitHub, Obsidian, Notion, and so on); `store.ts` keeps what the person set up in `connectors.json` in the vault (mode 600, kept across Start over); `mcp.ts` turns the enabled ones into `claude --mcp-config` and Codex `-c mcp_servers.*` arguments for each run, with tokens passed only through the child environment; `probe.ts` powers the Test button by speaking MCP to the server. `components/host/connectors.tsx` is the dialog; `components/host/palette.tsx` is the Ctrl/Cmd K palette. Connectors work only where `cliAgentsEnabled()` is true.
- `scripts/` holds the desktop packaging and release steps.

## Rules

- Use only official sign-in. Do not read browser cookies or another app's stored tokens. Do not call undocumented usage endpoints.
- Never invent a remaining-usage percent. Show one only when the provider reports it. Grok reports a percent; Deepseek and Kimi report balances.
- Keys and tokens stay in `accounts.json` in the vault, mode 0600. They are never sent to the browser.
- Do not commit `data/`, `dist/`, `.next/`, or `node_modules/`.
- Do not add sample content to `seed/vault`. A new copy starts empty.
- Claude Code and Codex start programs on the computer, so they run only when `HOST_DESKTOP=1` (set by `desktop/main.mjs` for its server) or `HOST_ALLOW_CLI=1`, and the routes that start them refuse requests whose Origin is another site (`lib/origin.ts`). Elsewhere the account rows read "Desktop app only" and the account menu hides them. Never pass text a person typed as a command-line argument to them.
- A conversation set to an account that is not signed in must not send: `runAgent` throws `NotSignedInError` (HTTP 409, `code: "not_signed_in"`) instead of answering with the local worker.
- `npm run pack:desktop` ends with `scripts/smoke-server.mjs`, which copies each packaged server to a temp folder, adds a temp project folder, and runs a sample edit there. It also accepts extra server folders as arguments.
- Model servers (Ollama, LM Studio, llama.cpp, vLLM, Jan, OpenRouter, any OpenAI-compatible URL) are accounts with id `local:<slug>`, kept in `accounts.json` under `endpoints`. `lib/accounts/endpoints.ts` holds presets, address checks (plain http only on this computer or the home network), discovery of running servers on their usual ports, model and vision detection, and the streamed chat call (reasoning in `<think>` tags is hidden). `tests/endpoints.test.ts` tests it against a fake Ollama.

## Git, Branching & Changelog Workflow

- **Never commit or push directly to `main`.** Only the repo owner promotes `dev` to `main`. A push to `main` publishes a release (see Releases and updates), so promotion is the release step.
- **All work goes to `dev` first.** Commit directly to `dev` when working locally. The owner tests `dev`, then promotes it.
- **If the environment requires a temporary `claude/*` branch**, open the pull request targeting `dev` (not `main`) and clean up the temporary branch once merged. Do not leave stale `claude/*` branches behind. (`.github/workflows/delete-merged-branch.yml` deletes a PR's branch after it merges, once it is on the default branch.)
- **Maintain `CHANGELOG.md` at the repo root.** For every change committed to `dev`, add a brief entry under `## [Unreleased]`, grouped by Added / Changed / Fixed. When `dev` is promoted to `main`, move those entries under the new version heading and date (this matches `release-notes/<version>.md`).
- Pull requests run the release build and tests without publishing, so a PR into `dev` is checked before it lands.
- Pushes to `dev` and pull requests also keep the installers as a `test-installers` artifact on the Release workflow run (14 days). The owner's flow: changes land in `dev`, the owner installs that build and tests it for a while, problems are fixed in `dev` and retested, and only then is `dev` promoted to `main` as a release.
