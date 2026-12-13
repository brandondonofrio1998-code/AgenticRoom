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
- Empty folders now count toward the 400-item project file list, and the scan has a folder budget; live polling no longer sends a new request while the last one is unfinished. (F5)
- Multi-file HTML previews load their stylesheets, scripts and images: files are served at `/api/site/<project>/<path>`, and older query-string links get a matching base address. (F6)

### Added
- Workflow that deletes a pull request's branch automatically after it merges (PR 24).
- `dev` branch and a dev → main workflow: all changes land on `dev` first; the owner tests and promotes it to `main`, which publishes the release.
- This changelog, and the Git, Branching & Changelog Workflow rules in `AGENTS.md` and `CLAUDE.md`.
