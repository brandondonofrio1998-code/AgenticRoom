"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AccountPublic, AgentId } from "@/lib/types";

export function AccountsSection({
  accounts,
  onChange,
}: {
  accounts: AccountPublic[];
  onChange: (accounts: AccountPublic[], message?: string) => void;
}) {
  const [openId, setOpenId] = useState<AgentId | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<AgentId | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function post(body: Record<string, string>) {
    const response = await fetch("/api/accounts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await response.json()) as { accounts?: AccountPublic[]; error?: string; url?: string; message?: string };
    if (!response.ok) throw new Error(payload.error || "Could not update that account.");
    return payload;
  }

  async function run(id: AgentId, body: Record<string, string>) {
    setBusy(id);
    setNotice(null);
    try {
      const payload = await post(body);
      if (payload.accounts) onChange(payload.accounts, payload.message);
      if (payload.url) {
        const popup = window.open(payload.url, "_blank", "noopener,noreferrer");
        if (!popup) setNotice("Allow the pop-up, or open the sign-in page from the button again.");
      }
      if (payload.message) setNotice(payload.message);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not update that account.");
    } finally {
      setBusy(null);
      setKey("");
    }
  }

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
                onClick={() => {
                  setKey("");
                  setOpenId(open ? null : account.id);
                }}
              >
                <span className="min-w-0 flex-1 truncate text-sm">{account.name}</span>
                {account.usage.remainingPercent != null && (
                  <span className="inline-block h-1.5 w-14 border border-border" aria-hidden>
                    <span
                      className="block h-full bg-primary"
                      style={{ width: `${account.usage.remainingPercent}%` }}
                    />
                  </span>
                )}
                <span className="shrink-0 text-[11px] text-muted-foreground">{account.usage.summary}</span>
              </button>
              {open && (
                <div className="space-y-2 border-t px-2 py-2 text-[12px] leading-5 text-muted-foreground">
                  <p>{account.usage.detail}</p>
                  {account.accountLabel && <p className="text-foreground">{account.accountLabel}</p>}
                  {account.error && <p className="text-destructive">{account.error}</p>}
                  {account.signedIn && account.models.length > 0 && (
                    <label className="block space-y-1 text-foreground">
                      Model
                      <select
                        className="w-full border bg-card px-2 py-1"
                        value={account.model || ""}
                        onChange={(event) => void run(account.id, { action: "model", provider: account.id, model: event.target.value })}
                      >
                        {account.models.map((model) => (
                          <option key={model.id} value={model.id}>
                            {model.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {account.connect === "oauth" && !account.signedIn && (
                      <Button size="sm" disabled={busy === account.id} onClick={() => void run(account.id, { action: "start", provider: account.id })}>
                        {account.waiting || busy === account.id ? "Waiting…" : `Sign in with ${account.name}`}
                      </Button>
                    )}
                    {account.id === "claude" && (
                      <>
                        <Button size="sm" variant="outline" disabled={busy === account.id} onClick={() => void run(account.id, { action: "claude-login" })}>
                          Open Claude sign-in
                        </Button>
                        <Button size="sm" disabled={busy === account.id} onClick={() => void run(account.id, { action: "claude-check" })}>
                          Check again
                        </Button>
                      </>
                    )}
                    {account.connect === "key" && (
                      <form
                        className="flex w-full gap-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void run(account.id, { action: "key", provider: account.id, key });
                        }}
                      >
                        <Input
                          type="password"
                          value={key}
                          onChange={(event) => setKey(event.target.value)}
                          placeholder={account.signedIn ? "Replace the saved key" : "API key"}
                          aria-label={`${account.name} API key`}
                          className="h-8"
                        />
                        <Button size="sm" type="submit" disabled={busy === account.id || key.trim().length < 8}>
                          Save
                        </Button>
                      </form>
                    )}
                    {account.signedIn && account.id !== "cursor" && (
                      <Button size="sm" variant="outline" disabled={busy === account.id} onClick={() => void run(account.id, { action: "signout", provider: account.id })}>
                        Sign out
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {notice && <p className="px-1 pt-2 text-[11px] text-muted-foreground">{notice}</p>}
    </section>
  );
}
