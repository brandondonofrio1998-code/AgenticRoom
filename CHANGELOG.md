# Changelog

All notable changes to AgenticRoom. Entries for the next release go under `[Unreleased]`, grouped by Added / Changed / Fixed. When `dev` is promoted to `main`, they move under the new version and date. Per-release notes shown in the app live in `release-notes/`.

## [Unreleased]

### Added
- Dark mode: System, Light and Dark, layered on every theme (Settings → Appearance, plus a quick toggle by the Settings gear). Light themes follow the computer in System mode; dark themes such as Phosphor stay dark unless Light is chosen. The choice is saved, applied before the first paint (no white flash), and the desktop window frame and background follow it.
- `npm run pack:desktop -- --all` (or `PACK_ALL=1`) to build every target from any computer.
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
