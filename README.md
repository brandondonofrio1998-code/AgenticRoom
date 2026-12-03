# AgenticRoom

AgenticRoom is a free local workspace for running coding agents side by side. You use it yourself, and you can hand a friend their own copy. Chats, notes, live cards, a project folder, and a page preview sit on a canvas you can pan and zoom. The work is plain files in a vault folder on the machine that runs that copy.

There is no account and no payment. One running copy is one person’s workspace. A friend who installs AgenticRoom gets an empty vault of their own. Their chats and project files stay on their computer.

The first canvas, Studio, is a sample project called Northline, a trail journal. The columns named Claude, ChatGPT, and Gemini are examples so you can see real agent names side by side. Ask Claude to change the page and the preview updates from the saved file. An arrow carries a finished answer to ChatGPT.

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

The vault is created at `data/vault` the first time AgenticRoom starts, copied from `seed/vault`. Settings → Restore sample puts that copy back.

## What you can do

- Pan the canvas, zoom, drag cards, and focus one card.
- Run several agents. The local worker edits the Northline page, writes notes, builds cards, and can start another agent. No API key is required.
- Pass work along a flow. When one chat finishes, its answer is sent to the next chat.
- Turn notes, cards, the terminal, web pages, and flows on or off in Settings.
- Run `ls` in the project terminal. `git` and `npm` run only when that project has its own `.git` or `package.json`.
- Check for updates from the version button. AgenticRoom compares its version with the latest [GitHub release](https://github.com/brandondonofrio1998-code/AgenticRoom/releases).

## Accounts

The left list has an Accounts section:

- **ChatGPT** uses Sign in with ChatGPT, then lists the models on that plan. ChatGPT does not tell other apps a remaining percent. If a request hits the plan limit, the row says the limit is reached.
- **Grok** uses your xAI sign-in. A SuperGrok or X Premium plan shows how much of the weekly pool is left.
- **Claude** opens Claude Code’s own sign-in. AgenticRoom does not keep that password. Claude does not give other apps a remaining percent; `/usage` in Claude Code does.
- **Gemini, Deepseek, and Kimi** take an API key kept in the vault. Deepseek and Kimi show the account balance. Gemini does not report a remaining percent.
- **Cursor** keeps its usage inside Cursor. AgenticRoom cannot sign into that subscription.

Each conversation has an account menu. The local worker still edits the sample page, then the signed-in model adds its reply.

Settings → Agent still has a local worker, an OpenAI-compatible endpoint (Ollama, or a key for OpenAI, OpenRouter, Groq, xAI, or Gemini), and the Claude or Codex CLIs when `HOST_ALLOW_CLI=1`.

## This phone, and Windows, Mac, and Linux

AgenticRoom is a web app with a manifest, so Chrome and Edge can install it:

- Android and desktop: browser menu → Install app, or Add to Home screen. It opens full screen.
- The in-app check compares the installed version with the latest GitHub release when you open Updates.

A desktop window is included for Windows, Mac, and Linux. While developing, start the server, then open the window:

```bash
npm run dev
npm run desktop
```

Installable files are a Windows setup program and Mac disk images:

```bash
npm run pack:desktop
```

That writes `dist/AgenticRoom-Setup-<version>.exe` with `latest.yml`, plus `dist/AgenticRoom-<version>-mac-apple-silicon.dmg` and `dist/AgenticRoom-<version>-mac-intel.dmg`. They are unsigned. On Windows, the system may ask you to confirm the publisher. On a Mac, open the disk image and drag AgenticRoom into Applications. The first launch is blocked because Apple has not notarized it: choose Done, then open System Settings → Privacy & Security, scroll to Security, and click Open Anyway next to AgenticRoom. The app keeps its vault in the AgenticRoom application-data folder on that computer and starts its own local server. No separate terminal is required.

### Updates

The installed app checks [GitHub Releases](https://github.com/brandondonofrio1998-code/AgenticRoom/releases) when it opens and every six hours.

- **Windows** downloads the new version in the background, then asks to restart. If you choose Later, it installs when you quit.
- **Mac** asks whether to download the new disk image for that Mac. Drag the new copy into Applications to replace the old one. macOS lets an app replace itself only when it is signed with an Apple Developer ID, and these builds are not.

Your vault is not touched by an update.

To publish a release, raise `version` in `package.json` and `lib/version.ts`, run `npm run pack:desktop`, then run `GH_TOKEN=<token with release access> npm run release`. Installed copies pick it up on their next check.

On Linux, the Windows installer step needs Wine, including 32-bit Wine, because the setup program is a 32-bit NSIS executable. The disk images need `mkfs.hfsplus` from hfsprogs, plus the `hfsplus` and `dmg` tools from [libdmg-hfsplus](https://github.com/mozilla/libdmg-hfsplus), with `HFSPLUS` and `DMG` set to those two binaries, and `rcodesign` from [apple-codesign](https://github.com/indygreg/apple-platform-rs/releases) (or `RCODESIGN`) for the ad-hoc signature. On a Mac, `npm run pack:desktop` builds the disk images directly.

## Not in this version

Voice typing, a phone remote, an element picker, and per-agent git worktrees are not built yet. The built-in parts are switches in Settings. The parts above are the ones that run.
