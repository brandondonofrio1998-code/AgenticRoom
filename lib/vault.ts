import fs from "fs";
import path from "path";
import { inside, safeId } from "@/lib/paths";
import { compareSemver } from "@/lib/semver";
import type {
  AgentId,
  CanvasDoc,
  CanvasNode,
  ChatDoc,
  HostState,
  NoteDoc,
  PluginFlags,
  ProjectDoc,
  ProjectFile,
  ProviderId,
  Settings,
  SettingsPublic,
  ThemeId,
} from "@/lib/types";
import { HOST_VERSION } from "@/lib/version";
import { checkUpdates } from "@/lib/updates";
import { cliStatus } from "@/lib/terminal";

const DEFAULT_PLUGINS: PluginFlags = {
  notes: true,
  terminal: true,
  web: true,
  flows: true,
  cards: true,
};

export function vaultRoot(): string {
  return process.env.HOST_VAULT
    ? path.resolve(process.env.HOST_VAULT)
    : path.join(process.cwd(), "data", "vault");
}

export function seedRoot(): string {
  return path.join(process.cwd(), "seed", "vault");
}

export function ensureVault(): string {
  const dest = vaultRoot();
  if (!fs.existsSync(path.join(dest, "settings.json"))) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(seedRoot(), dest, { recursive: true });
  }
  migrateSampleAgents(dest);
  return dest;
}

export function resetVault(): string {
  const dest = vaultRoot();
  fs.rmSync(dest, { recursive: true, force: true });
  return ensureVault();
}

export function readJson<T>(relativePath: string): T {
  const file = inside(ensureVault(), relativePath);
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

export function writeJson(relativePath: string, value: unknown): void {
  const file = inside(ensureVault(), relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

export function readText(relativePath: string): string {
  return fs.readFileSync(inside(ensureVault(), relativePath), "utf8");
}

export function writeText(relativePath: string, contents: string): void {
  const file = inside(ensureVault(), relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

export function readSettings(): Settings {
  const raw = readJson<Partial<Settings>>("settings.json");
  return {
    provider: isProvider(raw.provider) ? raw.provider : "local",
    compatibleBaseUrl: raw.compatibleBaseUrl || "",
    compatibleModel: raw.compatibleModel || "",
    compatibleKey: raw.compatibleKey || "",
    plugins: { ...DEFAULT_PLUGINS, ...raw.plugins },
    updateFeedUrl: raw.updateFeedUrl || "",
    theme: isTheme(raw.theme) ? raw.theme : "phosphor",
  };
}

export function publicSettings(settings: Settings): SettingsPublic {
  const { compatibleKey, ...rest } = settings;
  return { ...rest, hasKey: compatibleKey.length > 0 };
}

export function saveSettings(patch: Partial<Settings> & { compatibleKey?: string }): Settings {
  const current = readSettings();
  const next: Settings = {
    ...current,
    provider: isProvider(patch.provider) ? patch.provider : current.provider,
    compatibleBaseUrl: patch.compatibleBaseUrl ?? current.compatibleBaseUrl,
    compatibleModel: patch.compatibleModel ?? current.compatibleModel,
    plugins: { ...current.plugins, ...patch.plugins },
    updateFeedUrl: patch.updateFeedUrl ?? current.updateFeedUrl,
    theme: isTheme(patch.theme) ? patch.theme : current.theme,
    compatibleKey: current.compatibleKey,
  };
  if (patch.compatibleKey && patch.compatibleKey !== "••••••••") {
    next.compatibleKey = patch.compatibleKey;
  }
  writeJson("settings.json", next);
  return next;
}

export function listCanvases(): { id: string; name: string }[] {
  const dir = inside(ensureVault(), "canvases");
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      const doc = readJson<CanvasDoc>(`canvases/${name}`);
      return { id: doc.id, name: doc.name };
    })
    .sort((a, b) => Number(b.id === "studio") - Number(a.id === "studio") || a.name.localeCompare(b.name));
}

export function readCanvas(id: string): CanvasDoc {
  return readJson<CanvasDoc>(`canvases/${safeId(id)}.json`);
}

export function writeCanvas(doc: CanvasDoc): void {
  const saved = readCanvas(doc.id);
  saved.name = doc.name || saved.name;
  saved.pan = doc.pan;
  saved.zoom = clamp(doc.zoom, 0.4, 1.6);
  saved.nodes = doc.nodes;
  saved.edges = doc.edges;
  writeJson(`canvases/${saved.id}.json`, saved);
}

export function saveLayout(input: {
  id: string;
  pan: { x: number; y: number };
  zoom: number;
  nodes: Pick<CanvasNode, "id" | "x" | "y" | "w" | "h" | "z">[];
}): CanvasDoc {
  const canvas = readCanvas(input.id);
  canvas.pan = {
    x: Number(input.pan.x) || 0,
    y: Number(input.pan.y) || 0,
  };
  canvas.zoom = clamp(Number(input.zoom) || 1, 0.4, 1.6);
  for (const update of input.nodes) {
    const node = canvas.nodes.find((item) => item.id === update.id);
    if (!node) continue;
    node.x = Number(update.x) || 0;
    node.y = Number(update.y) || 0;
    node.w = clamp(Number(update.w) || node.w, 220, 720);
    node.h = clamp(Number(update.h) || node.h, 160, 720);
    node.z = Number(update.z) || node.z;
  }
  writeJson(`canvases/${canvas.id}.json`, canvas);
  return canvas;
}

export function listChats(): ChatDoc[] {
  const dir = inside(ensureVault(), "chats");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => readJson<ChatDoc>(`chats/${name}`));
}

export function readChat(id: string): ChatDoc {
  return readJson<ChatDoc>(`chats/${safeId(id)}.json`);
}

export function writeChat(chat: ChatDoc): void {
  writeJson(`chats/${safeId(chat.id)}.json`, chat);
}

export function listProjects(): ProjectDoc[] {
  const root = inside(ensureVault(), "projects");
  if (!fs.existsSync(root)) return [];
  const projects: ProjectDoc[] = [];
  for (const name of fs.readdirSync(root)) {
    const marker = path.join(root, name, "project.json");
    if (!fs.existsSync(marker)) continue;
    projects.push(readJson<ProjectDoc>(`projects/${name}/project.json`));
  }
  return projects;
}

export function projectFiles(project: ProjectDoc): ProjectFile[] {
  const folder = inside(ensureVault(), project.folder);
  const files: ProjectFile[] = [];
  walk(folder, folder, (relative) => {
    if (relative === "project.json") return;
    files.push({
      projectId: project.id,
      path: `${project.folder}/${relative}`.replace(/\\/g, "/"),
      name: relative,
    });
  });
  return files;
}

export function listNotes(): NoteDoc[] {
  const dir = inside(ensureVault(), "notes");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .map((name) => {
      const body = readText(`notes/${name}`);
      const heading = body.match(/^#\s+(.+)$/m)?.[1] || name.replace(/\.md$/, "");
      return { path: `notes/${name}`, title: heading, body };
    });
}

export function placeNode(canvasId: string, node: CanvasNode): CanvasDoc {
  const canvas = readCanvas(canvasId);
  const maxZ = canvas.nodes.reduce((highest, item) => Math.max(highest, item.z), 0);
  node.z = maxZ + 1;
  if (!node.x && !node.y) {
    const spot = freeSpot(canvas);
    node.x = spot.x;
    node.y = spot.y;
  }
  canvas.nodes.push(node);
  writeJson(`canvases/${canvas.id}.json`, canvas);
  return canvas;
}

export function removeNode(canvasId: string, nodeId: string): CanvasDoc {
  const canvas = readCanvas(canvasId);
  canvas.nodes = canvas.nodes.filter((node) => node.id !== nodeId);
  canvas.edges = canvas.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId);
  writeJson(`canvases/${canvas.id}.json`, canvas);
  return canvas;
}

export function addEdge(canvasId: string, from: string, to: string): CanvasDoc {
  const canvas = readCanvas(canvasId);
  if (from === to) throw new Error("A flow needs two different chats.");
  const source = canvas.nodes.find((node) => node.id === from && node.kind === "chat");
  const target = canvas.nodes.find((node) => node.id === to && node.kind === "chat");
  if (!source || !target) throw new Error("Flows join two agent chats.");
  if (!canvas.edges.some((edge) => edge.from === from && edge.to === to)) {
    canvas.edges.push({ id: `edge-${from}-${to}`.slice(0, 48), from, to });
  }
  writeJson(`canvases/${canvas.id}.json`, canvas);
  return canvas;
}

export async function readState(canvasId?: string): Promise<HostState> {
  ensureVault();
  const canvases = listCanvases();
  const selected = canvases.some((item) => item.id === canvasId)
    ? canvasId!
    : canvases.some((item) => item.id === "studio")
      ? "studio"
      : canvases[0]?.id;
  if (!selected) throw new Error("The vault has no canvas.");
  const canvas = readCanvas(selected);
  const projects = listProjects();
  const settings = readSettings();
  return {
    version: HOST_VERSION,
    vaultPath: vaultRoot(),
    settings: publicSettings(settings),
    canvases,
    canvas,
    chats: listChats(),
    projects,
    projectFiles: projects.flatMap(projectFiles),
    notes: listNotes(),
    update: await checkUpdates(),
    clis: cliStatus(),
  };
}

function walk(dir: string, root: string, visit: (relative: string) => void): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(absolute, root, visit);
      continue;
    }
    visit(path.relative(root, absolute).replace(/\\/g, "/"));
  }
}

function freeSpot(canvas: CanvasDoc): { x: number; y: number } {
  const right = canvas.nodes.reduce((max, node) => Math.max(max, node.x + node.w), 40);
  return { x: right + 32, y: 48 };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isProvider(value: unknown): value is ProviderId {
  return value === "local" || value === "compatible" || value === "claude" || value === "codex";
}

const SAMPLE_AGENTS: Record<string, { title: string; agent: AgentId; from: string }> = {
  pricing: { title: "Claude", agent: "claude", from: "Pricing" },
  changelog: { title: "ChatGPT", agent: "chatgpt", from: "Changelog" },
  desk: { title: "Gemini", agent: "gemini", from: "Desk" },
};

function migrateSampleAgents(dest: string): void {
  for (const [id, sample] of Object.entries(SAMPLE_AGENTS)) {
    const file = path.join(dest, "chats", `${id}.json`);
    if (!fs.existsSync(file)) continue;
    const chat = JSON.parse(fs.readFileSync(file, "utf8")) as ChatDoc;
    let changed = false;
    if (chat.title === sample.from) {
      chat.title = sample.title;
      changed = true;
    }
    if (!chat.agent) {
      chat.agent = sample.agent;
      changed = true;
    }
    for (const message of chat.messages) {
      const next = message.text
        .replaceAll("Send me a change from Pricing", "Send me a change from Claude")
        .replaceAll("Desk stays with the canvas. Ask for a card, a note, another agent, or a change to the Northline page.", "This column is Gemini. Ask for a card, a note, or a change to the sample Northline page.");
      if (next !== message.text) {
        message.text = next;
        changed = true;
      }
    }
    if (changed) fs.writeFileSync(file, JSON.stringify(chat, null, 2) + "\n");
  }
  const canvases = path.join(dest, "canvases");
  if (!fs.existsSync(canvases)) return;
  for (const name of fs.readdirSync(canvases)) {
    if (!name.endsWith(".json")) continue;
    const file = path.join(canvases, name);
    const canvas = JSON.parse(fs.readFileSync(file, "utf8")) as CanvasDoc;
    let changed = false;
    for (const node of canvas.nodes) {
      const sample = node.chatId ? SAMPLE_AGENTS[node.chatId] : undefined;
      if (sample && node.title === sample.from) {
        node.title = sample.title;
        changed = true;
      }
    }
    if (changed) fs.writeFileSync(file, JSON.stringify(canvas, null, 2) + "\n");
  }
}

function isTheme(value: unknown): value is ThemeId {
  return value === "phosphor" || value === "amber" || value === "paper" || value === "signal";
}

export function uniqueRelative(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, "/");
  if (!fs.existsSync(inside(ensureVault(), normalized))) return normalized;
  const extension = path.extname(normalized);
  const stem = normalized.slice(0, -extension.length);
  return uniqueRelative(`${stem}-${Date.now().toString(36)}${extension}`);
}

export function newerVersion(latest: string, current: string): boolean {
  return compareSemver(latest, current) > 0;
}
