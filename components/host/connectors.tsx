"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, ExternalLink, FolderOpen, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { desktopBridge } from "@/components/host/add-project";
import type { ConnectorPublic } from "@/lib/connectors/public";

type Payload = { connectors: ConnectorPublic[]; available: boolean };
type Probe = { ok: true; tools: string[]; server: string } | { ok: false; error: string };

async function call(body: unknown): Promise<Payload & { result?: Probe }> {
  const response = await fetch("/api/connectors", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "Something went wrong.");
  return payload;
}

/** Loads the connector list once, and keeps the count the header shows. */
export function useConnectors() {
  const [data, setData] = useState<Payload | null>(null);
  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/connectors", { cache: "no-store" });
      if (response.ok) setData(await response.json());
    } catch {
      // The header just shows no count.
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { data, setData, refresh, on: data ? data.connectors.filter((item) => item.enabled && !item.problem).length : 0 };
}

function Badge({ item, size = "md" }: { item: Pick<ConnectorPublic, "name" | "hue">; size?: "md" | "lg" }) {
  const letters = item.name.replace(/[^A-Za-z0-9 ]/g, "").split(" ").filter(Boolean);
  const mark = (letters.length > 1 ? letters[0][0] + letters[1][0] : (letters[0] || "?").slice(0, 2)).toUpperCase();
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center border font-heading ${size === "lg" ? "size-12 text-xl" : "size-9 text-base"}`}
      style={{
        color: `oklch(0.8 0.12 ${item.hue})`,
        borderColor: `oklch(0.8 0.12 ${item.hue} / 0.45)`,
        background: `linear-gradient(145deg, oklch(0.8 0.12 ${item.hue} / 0.18), oklch(0.8 0.12 ${item.hue} / 0.04))`,
      }}
    >
      {mark}
    </span>
  );
}

function Status({ item }: { item: ConnectorPublic }) {
  if (item.problem) return <span className="text-[11px] text-amber-400">{item.problem}</span>;
  if (item.connected && item.enabled)
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-primary">
        <span className="size-1.5 rounded-full bg-primary shadow-[0_0_6px_var(--primary)]" /> On
      </span>
    );
  if (item.connected) return <span className="text-[11px] text-muted-foreground">Paused</span>;
  return <span className="text-[11px] text-muted-foreground">Not connected</span>;
}

export function ConnectorsDialog({
  open,
  onOpenChange,
  data,
  onData,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: Payload | null;
  onData: (next: Payload) => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const items = useMemo(() => data?.connectors || [], [data]);
  const categories = useMemo(() => ["All", ...new Set(items.map((item) => item.category))], [items]);
  const shown = items.filter(
    (item) =>
      (category === "All" || item.category === category) &&
      `${item.name} ${item.tagline} ${item.category}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const current = items.find((item) => item.id === openId) || null;
  const available = data?.available !== false;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setOpenId(null);
          setAdding(false);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="border-b px-5 pt-5 pb-4">
          <DialogTitle className="font-heading text-2xl text-primary">Connectors</DialogTitle>
          <DialogDescription>
            Give Claude Code and Codex tools beyond your project folder: your notes, GitHub, the web, a database. They are
            switched on for every conversation, and tokens stay on this computer.
          </DialogDescription>
        </DialogHeader>
        {!available && (
          <p className="border-b bg-muted px-5 py-2 text-[13px]">Connectors work in the AgenticRoom desktop app, where Claude Code and Codex run.</p>
        )}
        {adding ? (
          <CustomForm onBack={() => setAdding(false)} onSaved={(next) => { onData(next); setAdding(false); }} />
        ) : current ? (
          <Detail key={current.id} item={current} available={available} onBack={() => setOpenId(null)} onData={onData} />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-2 px-5 py-3">
              <div className="relative min-w-48 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input className="pl-8" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search connectors" aria-label="Search connectors" />
              </div>
              <div className="flex flex-wrap gap-1" role="group" aria-label="Category">
                {categories.map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={category === name}
                    onClick={() => setCategory(name)}
                    className={`border px-2 py-1 text-[11px] tracking-wide transition-colors ${
                      category === name ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
            <ul className="grid min-h-0 flex-1 gap-2 overflow-auto px-5 pb-5 sm:grid-cols-2">
              {shown.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => setOpenId(item.id)}
                    className="group flex h-full w-full items-start gap-3 border bg-card/60 p-3 text-left transition-all hover:-translate-y-px hover:border-primary/60 hover:bg-card focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
                  >
                    <Badge item={item} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate font-heading text-base">{item.name}</span>
                        <Status item={item} />
                      </span>
                      <span className="mt-0.5 block text-[12px] leading-5 text-muted-foreground">{item.tagline}</span>
                    </span>
                  </button>
                </li>
              ))}
              {query === "" && category === "All" && (
                <li>
                  <button
                    type="button"
                    onClick={() => setAdding(true)}
                    disabled={!available}
                    className="flex h-full min-h-[4.5rem] w-full items-center gap-3 border border-dashed p-3 text-left text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground disabled:opacity-50"
                  >
                    <span className="grid size-9 place-items-center border border-dashed"><Plus className="size-4" /></span>
                    <span>
                      <span className="block font-heading text-base text-foreground">Add your own</span>
                      <span className="text-[12px]">Any MCP server, by its command</span>
                    </span>
                  </button>
                </li>
              )}
              {shown.length === 0 && <li className="col-span-full py-8 text-center text-sm text-muted-foreground">Nothing matches that.</li>}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Detail({ item, available, onBack, onData }: { item: ConnectorPublic; available: boolean; onBack: () => void; onData: (next: Payload) => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(item.fields.map((field) => [field.key, field.value])));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [probe, setProbe] = useState<Probe | null>(null);
  const bridge = desktopBridge();

  async function run(label: string, body: unknown) {
    setBusy(label);
    setError(null);
    try {
      const next = await call(body);
      onData(next);
      if (next.result) setProbe(next.result);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      return null;
    } finally {
      setBusy(null);
    }
  }

  const save = () => run("save", { action: "save", id: item.id, values, enabled: true });

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-auto px-5 py-4">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> All connectors
      </button>
      <div className="flex items-start gap-3">
        <Badge item={item} size="lg" />
        <div className="min-w-0 flex-1">
          <h3 className="font-heading text-2xl leading-none">{item.name}</h3>
          <div className="mt-1.5"><Status item={item} /></div>
        </div>
        {item.docs && (
          <a href={item.docs} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-primary">
            About <ExternalLink className="size-3" />
          </a>
        )}
      </div>
      <p className="text-[13px] leading-6 text-muted-foreground">{item.about}</p>
      {item.custom && (
        <dl className="space-y-1 border bg-card/60 p-3 font-mono text-[12px]">
          <div><dt className="inline text-muted-foreground">Command </dt><dd className="inline">{item.command}</dd></div>
          {item.args && <div className="whitespace-pre-wrap"><dt className="inline text-muted-foreground">Arguments </dt><dd className="inline">{item.args.replace(/\n/g, " ")}</dd></div>}
          {item.envNames && item.envNames.length > 0 && <div><dt className="inline text-muted-foreground">Secrets </dt><dd className="inline">{item.envNames.join(", ")} (saved)</dd></div>}
        </dl>
      )}
      {item.fields.length > 0 && (
        <div className="space-y-3">
          {item.fields.map((field) => (
            <label key={field.key} className="block space-y-1 text-sm">
              <span>{field.label}</span>
              <div className="flex gap-2">
                <Input
                  type={field.kind === "secret" ? "password" : "text"}
                  autoComplete="off"
                  spellCheck={false}
                  value={values[field.key] || ""}
                  disabled={!available}
                  placeholder={field.saved ? "Saved. Type to replace it." : field.placeholder}
                  onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}
                />
                {field.kind === "folder" && bridge && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={async () => {
                      const picked = await bridge.chooseFolder().catch(() => null);
                      if (picked) setValues((now) => ({ ...now, [field.key]: picked }));
                    }}
                  >
                    <FolderOpen /> Choose
                  </Button>
                )}
              </div>
              {field.help && <span className="block text-[12px] text-muted-foreground">{field.help}</span>}
            </label>
          ))}
        </div>
      )}
      {probe && (
        <div role="status" className={`border p-3 text-[13px] ${probe.ok ? "border-primary/50 bg-primary/5" : "border-destructive/50 bg-destructive/5 text-destructive"}`}>
          {probe.ok ? (
            <>
              <p className="flex items-center gap-1.5 text-primary"><Check className="size-4" /> Connected to {probe.server}. {probe.tools.length} tool{probe.tools.length === 1 ? "" : "s"} available.</p>
              {probe.tools.length > 0 && <p className="mt-1.5 font-mono text-[11px] leading-5 text-muted-foreground">{probe.tools.slice(0, 24).join(" · ")}{probe.tools.length > 24 ? " …" : ""}</p>}
            </>
          ) : (
            probe.error
          )}
        </div>
      )}
      {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {!item.custom && (
          <Button onClick={() => void save()} disabled={!available || busy !== null}>
            {busy === "save" ? "Saving…" : item.connected ? "Save" : "Connect"}
          </Button>
        )}
        {item.connected && (
          <>
            <Button variant="outline" onClick={() => void run("test", { action: "test", id: item.id })} disabled={!available || busy !== null || !!item.problem}>
              {busy === "test" ? "Testing…" : "Test"}
            </Button>
            <Button variant="outline" onClick={() => void run("enable", { action: "enable", id: item.id, enabled: !item.enabled })} disabled={!available || busy !== null}>
              {item.enabled ? "Pause" : "Turn on"}
            </Button>
            <Button variant="ghost" className="ml-auto text-destructive" onClick={async () => { if (await run("remove", { action: "remove", id: item.id })) onBack(); }} disabled={!available || busy !== null}>
              {item.custom ? "Remove" : "Disconnect"}
            </Button>
          </>
        )}
      </div>
      {busy === "test" && <p className="text-[12px] text-muted-foreground">The first test can take a minute while the connector downloads.</p>}
    </div>
  );
}

function CustomForm({ onBack, onSaved }: { onBack: () => void; onSaved: (next: Payload) => void }) {
  const [form, setForm] = useState({ name: "", command: "npx", args: "-y\n", env: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value });
  const area = "min-h-20 w-full rounded-sm border border-input bg-transparent px-2.5 py-1.5 font-mono text-[12px] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-auto px-5 py-4">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> All connectors
      </button>
      <h3 className="font-heading text-2xl leading-none">Add your own</h3>
      <p className="text-[13px] leading-6 text-muted-foreground">Any local MCP server. Enter the command that starts it, the way its readme shows, with one argument per line.</p>
      <label className="block space-y-1 text-sm"><span>Name</span><Input value={form.name} onChange={set("name")} placeholder="Linear" /></label>
      <label className="block space-y-1 text-sm"><span>Command</span><Input value={form.command} onChange={set("command")} placeholder="npx" spellCheck={false} /></label>
      <label className="block space-y-1 text-sm"><span>Arguments, one per line</span><textarea className={area} value={form.args} onChange={set("args")} spellCheck={false} /></label>
      <label className="block space-y-1 text-sm"><span>Secrets, NAME=value per line</span><textarea className={area} value={form.env} onChange={set("env")} spellCheck={false} placeholder="LINEAR_API_KEY=…" /></label>
      {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
      <Button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            onSaved(await call({ action: "add-custom", ...form }));
          } catch (err) {
            setError(err instanceof Error ? err.message : "Could not save it.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Saving…" : "Add connector"}
      </Button>
    </div>
  );
}
