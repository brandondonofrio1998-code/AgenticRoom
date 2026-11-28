# Host

Host is a free local workspace for running coding agents side by side. You use it yourself, and you can hand a friend their own copy. Chats, notes, live cards, a project folder, and a page preview sit on a canvas you can pan and zoom. The work is plain files in a vault folder on the machine that runs that copy.

There is no account and no payment. One running copy is one person’s workspace. A friend who installs Host gets an empty vault of their own. Their chats and project files stay on their computer.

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

The vault is created at `data/vault` the first time Host starts, copied from `seed/vault`. Settings → Restore sample puts that copy back.

## What you can do

- Pan the canvas, zoom, drag cards, and focus one card.
- Run several agents. The local worker edits the Northline page, writes notes, builds cards, and can start another agent. No API key is required.
- Pass work along a flow. When one chat finishes, its answer is sent to the next chat.
- Turn notes, cards, the terminal, web pages, and flows on or off in Settings.
- Run `ls` in the project terminal. `git` and `npm` run only when that project has its own `.git` or `package.json`.
- Check for updates from the version button. Host compares its version with `seed/update-feed.json`.

## Accounts

The left list has an Accounts section:

- **ChatGPT** uses Sign in with ChatGPT, then lists the models on that plan. ChatGPT does not tell other apps a remaining percent. If a request hits the plan limit, the row says the limit is reached.
- **Grok** uses your xAI sign-in. A SuperGrok or X Premium plan shows how much of the weekly pool is left.
- **Claude** opens Claude Code’s own sign-in. Host does not keep that password. Claude does not give other apps a remaining percent; `/usage` in Claude Code does.
- **Gemini, Deepseek, and Kimi** take an API key kept in the vault. Deepseek and Kimi show the account balance. Gemini does not report a remaining percent.
- **Cursor** keeps its usage inside Cursor. Host cannot sign into that subscription.

Each conversation has an account menu. The local worker still edits the sample page, then the signed-in model adds its reply.

Settings → Agent still has a local worker, an OpenAI-compatible endpoint (Ollama, or a key for OpenAI, OpenRouter, Groq, xAI, or Gemini), and the Claude or Codex CLIs when `HOST_ALLOW_CLI=1`.

## This phone, and Windows, Mac, and Linux

Host is a web app with a manifest, so Chrome and Edge can install it:

- Android and desktop: browser menu → Install app, or Add to Home screen. It opens full screen.
- The in-app check compares the installed version with the feed when you open Updates.

A desktop window is included for Windows, Mac, and Linux. Start the server, install Electron once, then open the window:

```bash
npm install --save-dev electron
npm run dev
npm run desktop
```

`desktop/main.mjs` loads `http://127.0.0.1:3847` (or `HOST_URL`) and asks the same update check on launch.

## Not in 0.1

Voice typing, a phone remote, an element picker, and per-agent git worktrees are not in this version. The built-in parts are switches in Settings. The parts above are the ones that run.
