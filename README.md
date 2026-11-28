# Host

Host is a free local workspace for running coding agents side by side. You use it yourself, and you can hand a friend their own copy. Chats, notes, live cards, a project folder, and a page preview sit on a canvas you can pan and zoom. The work is plain files in a vault folder on the machine that runs that copy.

There is no account and no payment. One running copy is one person’s workspace. A friend who installs Host gets an empty vault of their own. Their chats and project files stay on their computer.

The first canvas, Studio, is a sample project called Northline, a trail journal. Ask the Pricing agent to change the page and the preview updates from the saved file. An arrow carries a finished answer to the Changelog agent.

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

## Bring your own model

Settings → Agent:

- **Local worker** is the default. It edits files it understands and does not call out.
- **OpenAI-compatible** talks to Ollama on this machine (`http://127.0.0.1:11434/v1`), or to OpenAI, OpenRouter, Groq, xAI, or Gemini over https. The key stays in the vault and is not sent back to the browser.
- **Claude CLI** and **Codex CLI** run only when `HOST_ALLOW_CLI=1` and those commands are on `PATH`. Host still applies the local edit, then adds the CLI’s reply.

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
