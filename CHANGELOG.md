# Changelog

All notable changes to AgenticRoom. Entries for the next release go under `[Unreleased]`, grouped by Added / Changed / Fixed. When `dev` is promoted to `main`, they move under the new version and date. Per-release notes shown in the app live in `release-notes/`.

## [Unreleased]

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
- Linux builds for x64 and arm64: AppImage, deb, rpm, pacman (Arch, CachyOS, Manjaro) and tar.gz. Each bundles Node 22. Wayland and X11 both work. The AppImage updates itself; the other formats tell you when a new release exists. If the system blocks Chromium's sandbox (some Ubuntu 24.04 setups, hardened kernels), the app explains how to enable user namespaces or the sandbox helper; `AGENTICROOM_NO_SANDBOX=1` or `--no-sandbox` is an explicit opt-out.
- Claude Code and Codex are found in the usual Linux install folders (`/usr/bin`, Snap, Linuxbrew, `~/.cargo/bin`, pnpm, mise, asdf, fnm, nvm), including when the app starts from a launcher with a short PATH.
- The release workflow and `npm run release` publish the Linux packages and `latest-linux.yml` / `latest-linux-arm64.yml`.
- Workflow that deletes a pull request's branch automatically after it merges (PR 24).
- `dev` branch and a dev → main workflow: all changes land on `dev` first; the owner tests and promotes it to `main`, which publishes the release.
- This changelog, and the Git, Branching & Changelog Workflow rules in `AGENTS.md` and `CLAUDE.md`.
