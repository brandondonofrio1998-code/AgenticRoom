# Working on AgenticRoom

AgenticRoom is a free, local, single-person workspace for running AI agents side by side. It is not a paid service: no accounts, payment, or plugin store. Read `README.md` first.

## Stack

- Next.js 15 App Router, React 19, TypeScript, Tailwind 4, shadcn/ui.
- Fonts: Share Tech Mono for titles, JetBrains Mono for body. Square corners, dark phosphor field. Themes are `phosphor`, `amber`, `paper`, `signal` in `app/globals.css`, chosen in Settings.
- Desktop: Electron (`desktop/main.mjs`) starts the Next standalone server from the app's resources and keeps the vault in the app-data folder.

## Commands

```bash
npm install
npm run dev            # http://127.0.0.1:3847
npm test
npx eslint
npm run pack:desktop   # unsigned Windows setup .exe and Mac .dmg files in dist/
```

## Layout

- `components/host/` holds the workspace UI, settings, and accounts.
- `app/api/` holds the route handlers: state, chats, agent, accounts, settings, terminal, updates, vault.
- `lib/vault.ts` reads and writes the vault. First run copies `seed/vault` to `data/vault`, or to `HOST_VAULT` when set. Keep file paths inside the vault through `lib/paths.ts`.
- `lib/agent/` holds the local worker that edits the sample Northline page.
- `lib/accounts/` holds sign-in and usage for Claude, ChatGPT, Grok, Gemini, Deepseek, Kimi, and Cursor.
- `scripts/` holds the desktop packaging steps.

## Rules

- Use only official sign-in. Do not read browser cookies or another app's stored tokens. Do not call undocumented usage endpoints.
- Never invent a remaining-usage percent. Show one only when the provider reports it. Grok reports a percent; Deepseek and Kimi report balances.
- Keys and tokens stay in `accounts.json` in the vault, mode 0600. They are never sent to the browser.
- Do not commit `data/`, `dist/`, `.next/`, or `node_modules/`.
- The sample chat ids `pricing`, `changelog`, and `desk` stay fixed. Tests use them. Their display names are Claude, ChatGPT, and Gemini.
