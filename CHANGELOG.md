# Changelog

All notable changes to AgenticRoom. Entries for the next release go under `[Unreleased]`, grouped by Added / Changed / Fixed. When `dev` is promoted to `main`, they move under the new version and date. Per-release notes shown in the app live in `release-notes/`.

## [Unreleased]

### Added
- Linux builds for x64 and arm64: AppImage, deb, rpm, pacman (Arch, CachyOS, Manjaro) and tar.gz. Each bundles Node 22. Wayland and X11 both work. The AppImage updates itself; the other formats tell you when a new release exists. If the system blocks Chromium's sandbox (some Ubuntu 24.04 setups, hardened kernels), the app explains how to enable user namespaces or the sandbox helper; `AGENTICROOM_NO_SANDBOX=1` or `--no-sandbox` is an explicit opt-out.
- Claude Code and Codex are found in the usual Linux install folders (`/usr/bin`, Snap, Linuxbrew, `~/.cargo/bin`, pnpm, mise, asdf, fnm, nvm), including when the app starts from a launcher with a short PATH.
- The release workflow and `npm run release` publish the Linux packages and `latest-linux.yml` / `latest-linux-arm64.yml`.
- Workflow that deletes a pull request's branch automatically after it merges (PR 24).
- `dev` branch and a dev → main workflow: all changes land on `dev` first; the owner tests and promotes it to `main`, which publishes the release.
- This changelog, and the Git, Branching & Changelog Workflow rules in `AGENTS.md` and `CLAUDE.md`.
