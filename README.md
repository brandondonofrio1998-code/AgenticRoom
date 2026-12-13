# AgenticRoom

AgenticRoom is a free local workspace for running coding agents side by side. You use it yourself, and you can hand a friend their own copy. Chats, notes, live cards, a project folder, and a page preview sit on a canvas you can pan and zoom. The work is plain files in a vault folder on the machine that runs that copy.

There is no account and no payment. One running copy is one person’s workspace. A friend who installs AgenticRoom gets an empty vault of their own. Their chats and project files stay on their computer.

A new copy opens to one empty workspace with default settings. Add a project (a folder you already code in), open a conversation, and pick which signed-in account it sends to. Every conversation, project, note, and card is a window you can drag, resize, and snap next to the others.

## Run it

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:3847](http://127.0.0.1:3847).

```bash
npm test
npm run lint
```

The vault is created at `data/vault` the first time AgenticRoom starts, copied from `seed/vault`: one empty workspace and default settings. Settings → Start over clears the vault back to that, keeping sign-ins. Project folders elsewhere on the computer are never touched. A vault from 0.2.2 or earlier drops the old Northline sample once, on the first launch of 0.2.3, and keeps everything you made.

## What you can do

- Add a project with Choose folder in the installed app (the system folder dialog), or type the folder's path in a browser. You can also start an empty project inside the vault.
- Open as many windows as you want. Drag a title bar to move a window, and pull the corner grip or the right or bottom edge to resize. Edges snap to the workspace and to other windows, and an accent line shows the edge that is about to lock. Hold Alt to place a window freely. Double-click a title bar to fill the workspace. Tile arranges every open window in a grid. Positions are remembered.
- On a phone or a narrow window, one window shows at a time at full width, with tabs to switch and the list in the side sheet.
- Each conversation shows which account it sends to before you send. If that account is not signed in, the window says so and offers the sign-in right there, and nothing is sent until you sign in or switch the window to the local worker.
- The local worker (no account needed) writes notes, builds cards, starts another conversation, runs `ls`, `git status`, or `npm test` in the project, and edits a `site/index.html` page when the project has one.
- Pass work along a flow. When one chat finishes, its answer is sent to the next chat.
- Turn notes, cards, the terminal, web pages, and flows on or off in Settings.
- Run `ls` in the project terminal. `git` and `npm` run only when that project has its own `.git` or `package.json`.
- Check for updates from the version button. AgenticRoom compares its version with the latest [GitHub release](https://github.com/brandondonofrio1998-code/AgenticRoom/releases).

## Accounts

The left list has an Accounts section:

- **ChatGPT** uses Sign in with ChatGPT, then lists the models on that plan. ChatGPT does not tell other apps a remaining percent. If a request hits the plan limit, the row says the limit is reached.
- **Grok** uses your xAI sign-in. A SuperGrok or X Premium plan shows how much of the weekly pool is left.
- **Claude Code** and **Codex** run on your computer as the command-line tools you may already use, so they are available in the desktop app only. A window set to one of them works in its project folder and streams what it reads, edits, and runs, then its reply. AgenticRoom starts the tool for you; sign in with `claude` or `codex` once (the account row has a button that opens their own sign-in, and a Check again button). AgenticRoom never sees those passwords. Claude Code may edit files but asks for nothing else, so shell commands stay blocked unless your own Claude settings allow them; Codex runs in its workspace-write sandbox. Choose Stop to end a run. If a tool is missing, the window says so and links the install steps. Neither gives other apps a remaining percent; `/usage` in Claude Code and `/status` in Codex do.
- **Gemini, Deepseek, and Kimi** take an API key kept in the vault. Deepseek and Kimi show the account balance. Gemini does not report a remaining percent.
- **Cursor** keeps its usage inside Cursor. AgenticRoom cannot sign into that subscription.

Sign in to Claude Code or Codex with the account row's button (Sign in with Claude / Sign in to Codex). It opens the tool's own browser login, and the row updates by itself when you finish. Anthropic does not let other apps use a Claude account's login directly, so Claude always goes through Claude Code.

**Working together.** A window's "Works with" menu pairs it with another window. After one of them answers, it hands its answer to the other, which checks the work and does its part, for up to four hand-offs. An agent ends the exchange by replying DONE, and Stop ends it at once. The Both button sends one message to the pair at the same moment, with a note that they share the folder so they split the work and re-read files before editing. Pair a Claude Code window with a Codex window to have Claude and ChatGPT work on the same project. The ChatGPT account row alone only chats and cannot edit files.

Each conversation has an account menu under its title. A signed-in model answers in that window, working in the conversation's project folder. If the Grok sign-in page shows a code instead of returning to AgenticRoom, paste the code (or the whole address) into the box under Sign in with Grok.

**Connectors** (the plug button in the header) give Claude Code and Codex tools beyond the project folder, through the Model Context Protocol: GitHub, Obsidian (any folder of notes, no plugin needed), Notion, Brave Search, Context7, Fetch, a browser, Postgres, memory, and any MCP server you add by its command. Switch one on and every Claude Code or Codex window can use it. Tokens stay in the vault (`connectors.json`, readable only by you), reach the tools through their environment, and are never sent back to the page. Test starts the connector and lists its tools. Connectors that run through `npx` need Node.js, and Fetch needs `uv`. Press Ctrl or Cmd K for the command palette.

Settings → Agent still has a local worker, an OpenAI-compatible endpoint (Ollama, or a key for OpenAI, OpenRouter, Groq, xAI, or Gemini), and the older single-reply Claude or Codex CLI path when `HOST_ALLOW_CLI=1`. Setting `HOST_ALLOW_CLI=1` also turns on the Claude Code and Codex windows when you run the web app from source; the desktop app turns them on itself.

## This phone, and Windows, Mac, and Linux

AgenticRoom is a web app with a manifest, so Chrome and Edge can install it:

- Android and desktop: browser menu → Install app, or Add to Home screen. It opens full screen.
- The in-app check compares the installed version with the latest GitHub release when you open Updates.

A desktop window is included for Windows, Mac, and Linux. While developing, start the server, then open the window:

```bash
npm run dev
npm run desktop
```

Installable files are a Windows setup program, Mac disk images, and Linux packages:

```bash
npm run pack:desktop
```

That writes `dist/AgenticRoom-Setup-<version>.exe` with `latest.yml`, plus `dist/AgenticRoom-<version>-mac-apple-silicon.dmg` and `dist/AgenticRoom-<version>-mac-intel.dmg`. Linux builds are `AgenticRoom-<version>-linux-<cpu>.<ext>` for x64 and arm64 in five formats: `.AppImage` (any distro), `.deb` (Debian, Ubuntu, Mint, Pop!_OS), `.rpm` (Fedora, openSUSE, RHEL), `.pacman` (Arch, CachyOS, Manjaro, EndeavourOS: `sudo pacman -U <file>`) and `.tar.gz` (unpack anywhere and run `agenticroom`). They need glibc 2.31 or newer (Ubuntu 20.04, Debian 11, Fedora 32 and later, current Arch) and a kernel with the usual desktop features; Wayland and X11 both work. If the system blocks Chromium's sandbox (some Ubuntu 24.04 setups, containers, hardened kernels), the AppImage and tar.gz stop at startup with a message that says how to fix it (allow user namespaces, or make `chrome-sandbox` setuid). To run without the sandbox anyway, start with `AGENTICROOM_NO_SANDBOX=1` or `--no-sandbox`; that is less safe. They are unsigned. On Windows, the system may ask you to confirm the publisher. On a Mac, open the disk image and drag AgenticRoom into Applications. The first launch is blocked because Apple has not notarized it: choose Done, then open System Settings → Privacy & Security, scroll to Security, and click Open Anyway next to AgenticRoom. The app keeps its vault in the AgenticRoom application-data folder on that computer and starts its own local server. No separate terminal is required.

#### Building on Windows

On Windows, `npm run pack:desktop` builds only the Windows installer (`dist/AgenticRoom-Setup-<version>.exe`) and fetches only the Windows copy of Node.js. A Mac or Linux computer, or CI, builds every target; add `--all` (`node scripts/pack-desktop.mjs --all`) to force that anywhere. It works from PowerShell, Command Prompt, Git Bash, and MSYS2.

If PowerShell says `npm.ps1 cannot be loaded because running scripts is disabled`, either run `npm.cmd` instead of `npm` (for example `npm.cmd test`), or allow local scripts once with `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

### Updates

The installed app checks [GitHub Releases](https://github.com/brandondonofrio1998-code/AgenticRoom/releases) when it opens and every six hours.

- **Windows** downloads the new version in the background, then asks to restart. If you choose Later, it installs when you quit.
- **Linux AppImage** updates itself like Windows. The deb, rpm, pacman and tar.gz installs tell you a new release exists and open its download page, because the system or you own those files.
- **Mac** asks whether to download the new disk image for that Mac. Drag the new copy into Applications to replace the old one. macOS lets an app replace itself only when it is signed with an Apple Developer ID, and these builds are not.

Your vault is not touched by an update.

To publish a release, raise `version` in `package.json` and `lib/version.ts`, add `release-notes/<version>.md`, and merge to main. The Release workflow in GitHub Actions builds the installers, tests them, and publishes the release; installed copies pick it up on their next check. To publish by hand instead, run `npm run pack:desktop`, then `GH_TOKEN=<token with release access> npm run release release-notes/<version>.md`.

On Linux, the Linux packages need `rpm` (for `rpmbuild`) and `libarchive-tools` (for the pacman package) installed, and the first run downloads electron-builder's fpm. The Windows installer step needs Wine, including 32-bit Wine, because the setup program is a 32-bit NSIS executable. The disk images need `mkfs.hfsplus` from hfsprogs, plus the `hfsplus` and `dmg` tools from [libdmg-hfsplus](https://github.com/mozilla/libdmg-hfsplus), with `HFSPLUS` and `DMG` set to those two binaries, and `rcodesign` from [apple-codesign](https://github.com/indygreg/apple-platform-rs/releases) (or `RCODESIGN`) for the ad-hoc signature. On a Mac, `npm run pack:desktop` builds the disk images directly.

## Not in this version

Voice typing, a phone remote, and an element picker are not built yet. Per-agent git worktrees are a switch in Settings. The built-in parts are switches in Settings. The parts above are the ones that run.
