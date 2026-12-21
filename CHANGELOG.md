# Changelog

All notable changes to AgenticRoom. Entries for the next release go under `[Unreleased]`, grouped by Added / Changed / Fixed. When `dev` is promoted to `main`, they move under the new version and date. Per-release notes shown in the app live in `release-notes/`.

## [Unreleased]

### Added
- Per-project "Allow git and gh" switch (in the project's file list, off by default, with a warning). When on, Claude Code starts in that project with `--allowedTools "Bash(git *)" "Bash(gh *)"`, so it can branch, commit, push and open pull requests without an approval round for each command. Only these two wildcard rules are accepted; every other wildcard is still refused. Codex needs no switch.

### Changed
- The room's approval card lists every request an agent was refused in one turn, each with its own Approve and Deny, plus Approve all and Deny all. The agent carries on once every request has an answer, with all the approved ones allowed at once.

### Fixed
- With worktrees on, the conversation prompt now tells each Claude Code and Codex agent its own worktree folder instead of the main project folder, so the agent no longer edits the shared copy by mistake.
- Codex can now commit: its sandbox keeps a repository's `.git` folder read-only (and a worktree's `.git` points into the main repository, outside the worktree), so AgenticRoom adds the repository's git folder (and a worktree's own git folder) to Codex's writable folders on every run, new or resumed. New Codex sessions also start with `--cd` set to the project folder or worktree.
- Codex can now reach the internet from its sandbox (`git push`, `gh`, package installs). New Settings switch "Let Codex use the internet", on by default.

### Changed
- Pushes to `dev` (and pull requests) now keep the Windows, Mac and Linux installers as a 14-day `test-installers` artifact on the Release workflow run, so `dev` can be installed and tried before it is promoted. The x64 Arch/CachyOS `.pacman` package is also kept alone as `test-linux-x64-pacman` (about 125 MB instead of the whole set). Only `main` publishes a release.

### Added
- `Release notes` workflow: sets a published release's description from `release-notes/<version>.md` when that file changes on `main`, or on demand from the Actions tab.
- Settings: "Give each Claude Code and Codex window its own git worktree". In a project that is a git repository, each window works on its own branch (`agenticroom/<name>-<id>`) in a folder next to the repository, so agents no longer edit the same files. Off by default; falls back to the project folder, with a note, when git is not available. A window's session only resumes in the folder it started in.
- Approvals in the room: when Claude Code is refused a tool call (a shell command, a file outside the project, a web site), the room shows each request with Approve and Deny. Approve lets that exact command, path or site through and asks the agent to carry on; Deny just records it, and the other agents read the answer in the transcript. Codex runs sandboxed with approvals off, so it cannot ask.
- Room agents are told which permission mode they run in (Claude Code: acceptEdits, Codex: workspace-write with approvals off), so they stop asking for approvals nobody can give.

### Changed
- Conversation messages are kept up to 60,000 characters (was 6,000), and a longer one ends with a visible "cut here" note instead of being clipped silently.
- The transcript note now says how many earlier messages were left out.

### Fixed
- A turn that produces no new answer no longer reposts the agent's previous answer; only a reply written during that turn is accepted.
- Clicking a turn twice no longer gets a second answer from an agent that already answered the newest message ("Another round" still asks everyone again).
- After a Claude Code or Codex session is reset or replaced, the agent gets the whole conversation again instead of only what came after its last reply.
- Deleting a conversation while an agent is answering no longer fails the request; the reply stays in the agent's own window.
- A batch import that fails part-way removes the files it already wrote, and two files with the same name in one batch no longer collide.

## [0.5.0] - 2026-12-13

### Changed
- Security: `npm run dev` and `npm start` now listen on 127.0.0.1 only, and the API answers only requests addressed to this computer (127.0.0.1, localhost, [::1]). Set `AGENTICROOM_ALLOW_LAN=1` to opt out. (Codex review F7)
- The branch clean-up workflow only deletes `claude/*` branches and never `dev` or `main`; real failures now fail the run instead of being hidden. (B1)

### Fixed
- A window with no project no longer sends another project's files to the model or writes into it; a window whose project was removed gets a clear message. (F1)
- A model server's answer that is still being written is no longer marked "closed before this finished" by the next poll; all workers share one busy registry, and deleting a window stops a model answer too. (F2)
- Plain JSON answers from servers that ignore streaming (compact or pretty-printed, with newlines) are no longer discarded. (F3)
- Refreshing, adding, or token-refreshing an account no longer overwrites changes made while it waited, or brings back a removed server. (F4)
- Live updates while an agent works are now incremental: the page asks `/api/live` for only the windows and conversations that changed, and refreshes the full state every ~5 seconds instead of every 900 ms. (F5)
- Windows and conversations send only their newest 60 messages; a "Show earlier" button loads older pages from `/api/history`. (F5)
- A window that is answering is kept in memory and written to disk at most every 2 seconds (and immediately when it finishes), instead of rewriting the whole chat file every 300 ms. (F5)
- Project file lists and the installed-tool check are reused for a moment during polls; empty folders count toward the 400-item cap, the scan has a folder budget, and polling never stacks requests. (F5)
- Multi-file HTML previews load their stylesheets, scripts and images: files are served at `/api/site/<project>/<path>`, and older query-string links get a matching base address. (F6)

### Added
- Dark mode: System, Light and Dark, layered on every theme (Settings → Appearance, plus a quick toggle by the Settings gear). Light themes follow the computer in System mode; dark themes such as Phosphor stay dark unless Light is chosen. The choice is saved, applied before the first paint (no white flash), and the desktop window frame and background follow it.
- `npm run pack:desktop -- --all` (or `PACK_ALL=1`) to build every target from any computer.
- Linux builds for x64 and arm64: AppImage, deb, rpm, pacman (Arch, CachyOS, Manjaro) and tar.gz. Each bundles Node 22. Wayland and X11 both work. The AppImage updates itself; the other formats tell you when a new release exists. If the system blocks Chromium's sandbox (some Ubuntu 24.04 setups, hardened kernels), the app explains how to enable user namespaces or the sandbox helper; `AGENTICROOM_NO_SANDBOX=1` or `--no-sandbox` is an explicit opt-out.
- Claude Code and Codex are found in the usual Linux install folders (`/usr/bin`, Snap, Linuxbrew, `~/.cargo/bin`, pnpm, mise, asdf, fnm, nvm), including when the app starts from a launcher with a short PATH.
- The release workflow and `npm run release` publish the Linux packages and `latest-linux.yml` / `latest-linux-arm64.yml`.
- Workflow that deletes a pull request's branch automatically after it merges (PR 24).
- `dev` branch and a dev → main workflow: all changes land on `dev` first; the owner tests and promotes it to `main`, which publishes the release.
- This changelog, and the Git, Branching & Changelog Workflow rules in `AGENTS.md` and `CLAUDE.md`.

### Changed
- `package.json` gains `description` and `author` (clears two electron-builder warnings). README notes Windows build steps and the PowerShell `npm.ps1` workaround.

### Fixed
- Windows: `npm run pack:desktop` no longer fails silently (it ran `npx`, which is a `.cmd` shim); it runs electron-builder directly, prints spawn errors, and builds only the Windows installer by default.
- Windows: Node.js unpacking no longer breaks under Git Bash / MSYS2 (GNU `tar` read `C:\...` as a remote host); the system `tar.exe` is used, and only the target platform's Node.js is downloaded.
- `next build` pins the workspace root, so a `package-lock.json` in a parent folder no longer nests the standalone build and breaks packaging.
- Windows: the bundled-Node test read `PATH` while Windows uses `Path`.
- Better text contrast on the Liquid Glass, Handheld, Yosemite and Aero primary buttons and links.
