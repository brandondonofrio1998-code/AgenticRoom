# Changelog

All notable changes to AgenticRoom. Entries for the next release go under `[Unreleased]`, grouped by Added / Changed / Fixed. When `dev` is promoted to `main`, they move under the new version and date. Per-release notes shown in the app live in `release-notes/`.

## [Unreleased]

### Added
- Workflow that deletes a pull request's branch automatically after it merges (PR 24).
- `dev` branch and a dev → main workflow: all changes land on `dev` first; the owner tests and promotes it to `main`, which publishes the release.
- This changelog, and the Git, Branching & Changelog Workflow rules in `AGENTS.md` and `CLAUDE.md`.
