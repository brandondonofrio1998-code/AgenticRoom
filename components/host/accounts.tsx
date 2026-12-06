"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ENDPOINT_PRESETS, presetFor } from "@/lib/accounts/endpoints";
import type { AccountPublic, AgentId } from "@/lib/types";

type AccountReply = { accounts?: AccountPublic[]; error?: string; url?: string; message?: string };

export async function accountAction(body: Record<string, string>): Promise<AccountReply> {
  const response = await fetch("/api/accounts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as AccountReply;
  if (!response.ok) throw new Error(payload.error || "Could not update that account.");
  return payload;
}

/**
 * The sign-in buttons for one account. Used in the Accounts list and inside a conversation
 * window whose account is not signed in yet.
 */
export function SignInControls({
  account,
  onChange,
  compact = false,
}: {
  account: AccountPublic;
  onChange: (accounts: AccountPublic[]) => void;
  compact?: boolean;
}) {
  const [key, setKey] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function run(body: Record<string, string>) {
    setBusy(true);
    setNotice(null);
    try {
      const payload = await accountAction(body);
      if (payload.accounts) onChange(payload.accounts);
      if (payload.url) {
        const popup = window.open(payload.url, "_blank", "noopener,noreferrer");
        if (!popup && !isDesktop()) setNotice("Allow the pop-up, or choose the button again.");
      }
      if (payload.message) setNotice(payload.message);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not update that account.");
    } finally {
      setBusy(false);
      setKey("");
    }
  }

  const id = account.id;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {account.connect === "oauth" && !account.signedIn && (
          <Button size="sm" disabled={busy} onClick={() => void run({ action: "start", provider: id })}>
            {account.waiting ? `Restart ${account.name} sign-in` : busy ? "Opening…" : `Sign in with ${account.name}`}
          </Button>
        )}
        {account.connect === "cli" && account.available && !account.signedIn && account.installed !== false && (
          <>
            <Button size="sm" disabled={busy} onClick={() => void run({ action: "cli-login", provider: id })}>
              {account.waiting ? `Restart ${account.name} sign-in` : busy ? "Opening…" : id === "claude" ? "Sign in with Claude" : "Sign in to Codex"}
            </Button>
            {!account.waiting && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run({ action: "cli-check", provider: id })}>
                Check again
              </Button>
            )}
          </>
        )}
        {account.connect === "cli" && account.available && account.installed === false && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run({ action: "cli-check", provider: id })}>
            Check again
          </Button>
        )}
        {account.connect === "endpoint" && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run({ action: "endpoint-refresh", provider: id })}>
            {busy ? "Checking…" : "Refresh models"}
          </Button>
        )}
        {account.connect === "endpoint" && !compact && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run({ action: "signout", provider: id })}>
            Remove
          </Button>
        )}
        {account.signedIn && !compact && id !== "cursor" && account.connect !== "endpoint" && account.available && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run({ action: "signout", provider: id })}>
            Sign out
          </Button>
        )}
      </div>
      {account.connect === "cli" && account.available && account.installed === false && (
        <p className="text-[11px] leading-4 text-muted-foreground">
          Install {account.name} on this computer first, then choose Check again.{" "}
          <a
            className="text-primary underline"
            href={id === "claude" ? "https://code.claude.com/docs/en/setup" : "https://developers.openai.com/codex/cli"}
            target="_blank"
            rel="noreferrer"
          >
            How to install
          </a>
        </p>
      )}
      {id === "grok" && account.waiting && !account.signedIn && (
        <form
          className="space-y-1"
          onSubmit={(event) => {
            event.preventDefault();
            void run({ action: "grok-code", code }).then(() => setCode(""));
          }}
        >
          <p className="text-[11px] leading-4 text-muted-foreground">
            If the Grok page shows a code instead of returning here, paste the code or the whole address.
          </p>
          <div className="flex gap-2">
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="Code from the Grok page"
              aria-label="Grok sign-in code"
              autoComplete="off"
              className="h-8"
            />
            <Button size="sm" type="submit" disabled={busy || code.trim().length < 4}>
              Finish
            </Button>
          </div>
        </form>
      )}
      {account.connect === "endpoint" && account.endpoint && !compact && (
        <form
          className="flex w-full gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run({ action: "endpoint-refresh", provider: id, key });
          }}
        >
          <Input
            type="password"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            placeholder={account.endpoint.hasKey ? "Replace the saved key" : "Key, if the server wants one"}
            aria-label={`${account.name} key`}
            className="h-8"
          />
          <Button size="sm" type="submit" disabled={busy || key.trim().length < 4}>
            Save
          </Button>
        </form>
      )}
      {account.connect === "endpoint" && account.endpoint && (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {account.endpoint.vision ? "This model can look at pictures." : "This model answers in text only; pictures are turned off for it."}
        </p>
      )}
      {account.connect === "key" && (
        <form
          className="flex w-full gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run({ action: "key", provider: id, key });
          }}
        >
          <Input
            type="password"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            placeholder={account.signedIn ? "Replace the saved key" : `${account.name} API key`}
            aria-label={`${account.name} API key`}
            className="h-8"
          />
          <Button size="sm" type="submit" disabled={busy || key.trim().length < 8}>
            Save
          </Button>
        </form>
      )}
      {account.error && <p className="text-[11px] leading-4 text-destructive">{account.error}</p>}
      {notice && notice !== account.error && <p className="text-[11px] leading-4 text-muted-foreground">{notice}</p>}
    </div>
  );
}

export function AccountsSection({
  accounts,
  onChange,
}: {
  accounts: AccountPublic[];
  onChange: (accounts: AccountPublic[]) => void;
}) {
  const [openId, setOpenId] = useState<AgentId | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <section>
      <h2 className="px-1 text-[11px] tracking-widest text-primary/80 uppercase">Accounts</h2>
      <p className="px-1 pt-1 text-[11px] leading-4 text-muted-foreground">
        Sign in to the plan you already pay for. A remaining percent shows only when that account reports one.
      </p>
      <ul className="mt-2 space-y-1">
        {accounts.map((account) => {
          const open = openId === account.id;
          return (
            <li key={account.id} className="border border-border">
              <button
                type="button"
                className="flex w-full items-center gap-2 px-2 py-1.5 text-left"
                aria-expanded={open}
                onClick={() => setOpenId(open ? null : account.id)}
              >
                <StatusDot on={account.signedIn} />
                <span className="min-w-0 flex-1 truncate text-sm">{account.name}</span>
                {account.usage.remainingPercent != null && (
                  <span className="inline-block h-1.5 w-14 border border-border" aria-hidden>
                    <span className="block h-full bg-primary" style={{ width: `${account.usage.remainingPercent}%` }} />
                  </span>
                )}
                <span className="shrink-0 text-[11px] text-muted-foreground">{account.usage.summary}</span>
              </button>
              {open && (
                <div className="space-y-2 border-t px-2 py-2 text-[12px] leading-5 text-muted-foreground">
                  <p>{account.usage.detail}</p>
                  {account.accountLabel && <p className="text-foreground">{account.accountLabel}</p>}
                  {account.signedIn && account.models.length > 0 && (
                    <label className="block space-y-1 text-foreground">
                      Model
                      <select
                        className="w-full border bg-card px-2 py-1"
                        value={account.model || ""}
                        onChange={(event) => {
                          void accountAction({ action: "model", provider: account.id, model: event.target.value })
                            .then((payload) => payload.accounts && onChange(payload.accounts))
                            .catch((error: unknown) => setNotice(error instanceof Error ? error.message : "Could not change the model."));
                        }}
                      >
                        {account.models.map((model) => (
                          <option key={model.id} value={model.id}>
                            {model.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {account.id !== "cursor" && account.available && <SignInControls account={account} onChange={onChange} />}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {notice && <p className="px-1 pt-2 text-[11px] text-muted-foreground">{notice}</p>}
      <LocalModels onChange={(next, id) => { onChange(next); if (id) setOpenId(id); }} />
    </section>
  );
}

type Found = { kind: string; name: string; baseUrl: string; models: { id: string; name: string }[]; vision: string[] };

/** Add a model server: scan this computer for running ones, pick a ready-made setting, or type any OpenAI-compatible address. */
function LocalModels({ onChange }: { onChange: (accounts: AccountPublic[], newId?: AgentId) => void }) {
  const [found, setFound] = useState<Found[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState("ollama");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState(presetFor("ollama").baseUrl);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const preset = presetFor(kind);

  async function scan() {
    setScanning(true);
    setNotice(null);
    try {
      const response = await fetch("/api/accounts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "scan" }) });
      const payload = (await response.json()) as { found?: Found[]; error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not scan.");
      setFound(payload.found || []);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not scan.");
    } finally {
      setScanning(false);
    }
  }

  async function add(body: { kind: string; name: string; baseUrl: string; key: string }) {
    setBusy(true);
    setNotice(null);
    try {
      const payload = (await accountAction({ action: "endpoint-add", ...body })) as AccountReply & { id?: AgentId };
      if (payload.accounts) onChange(payload.accounts, payload.id);
      setFound((list) => list?.filter((item) => item.baseUrl !== body.baseUrl) || null);
      setAdding(false);
      setName("");
      setKey("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not add that server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 space-y-2 border border-dashed border-border p-2">
      <h3 className="text-[11px] tracking-widest text-primary/80 uppercase">Local and custom models</h3>
      <p className="text-[11px] leading-4 text-muted-foreground">
        Run Qwen, Llama, Gemma or any open model on this computer with Ollama, LM Studio, llama.cpp, vLLM or Jan, or use any server that speaks the OpenAI chat API.
        Once added it shows up as an account you can pick for any agent window.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={scanning} onClick={() => void scan()}>
          {scanning ? "Scanning…" : "Scan this computer"}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAdding((value) => !value)} aria-expanded={adding}>
          {adding ? "Close" : "Add a server"}
        </Button>
      </div>
      {found && found.length === 0 && (
        <p className="text-[11px] leading-4 text-muted-foreground">
          Nothing new is running on the usual ports. Start Ollama or LM Studio and scan again, or add a server by its address.
        </p>
      )}
      {found && found.length > 0 && (
        <ul className="space-y-1">
          {found.map((item) => (
            <li key={item.baseUrl} className="flex items-center gap-2 border border-border px-2 py-1 text-[12px]">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-foreground">{item.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {item.models.length} model{item.models.length === 1 ? "" : "s"} · {item.baseUrl}
                </span>
              </span>
              <Button size="sm" disabled={busy} aria-label={`Add ${item.name}`} onClick={() => void add({ kind: item.kind, name: item.name, baseUrl: item.baseUrl, key: "" })}>
                Add
              </Button>
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void add({ kind, name, baseUrl, key });
          }}
        >
          <label className="block space-y-1 text-[12px] text-foreground">
            Server
            <select
              className="w-full border bg-card px-2 py-1"
              value={kind}
              onChange={(event) => {
                setKind(event.target.value);
                setBaseUrl(presetFor(event.target.value).baseUrl);
              }}
            >
              <optgroup label="On this computer">
                {ENDPOINT_PRESETS.filter((item) => item.local).map((item) => (
                  <option key={item.kind} value={item.kind}>{item.name}</option>
                ))}
              </optgroup>
              <optgroup label="Hosted, with your own key">
                {ENDPOINT_PRESETS.filter((item) => !item.local && item.kind !== "custom").map((item) => (
                  <option key={item.kind} value={item.kind}>{item.name}</option>
                ))}
              </optgroup>
              <option value="custom">Other OpenAI-compatible server</option>
            </select>
          </label>
          <p className="text-[11px] leading-4 text-muted-foreground">{preset.hint}</p>
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder={`Name (${preset.name})`} aria-label="Server name" className="h-8" maxLength={40} />
          <Input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="http://127.0.0.1:11434/v1" aria-label="Server address" className="h-8" autoComplete="off" />
          <Input
            type="password"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            placeholder={preset.needsKey ? "API key" : "API key (leave empty for local servers)"}
            aria-label="Server key"
            className="h-8"
            autoComplete="off"
          />
          <Button size="sm" type="submit" disabled={busy || !baseUrl.trim() || (preset.needsKey && key.trim().length < 4)}>
            {busy ? "Connecting…" : "Connect"}
          </Button>
        </form>
      )}
      {notice && <p className="text-[11px] leading-4 text-destructive">{notice}</p>}
    </div>
  );
}

export function StatusDot({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={`inline-block size-2 shrink-0 rounded-full ${on ? "bg-primary shadow-[0_0_6px_var(--primary)]" : "border border-muted-foreground"}`}
    />
  );
}

function isDesktop(): boolean {
  return typeof window !== "undefined" && Boolean((window as { agenticroom?: unknown }).agenticroom);
}
