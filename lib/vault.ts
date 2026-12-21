import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { inside, safeId } from "@/lib/paths";
import { compareSemver } from "@/lib/semver";
import type {
  CanvasDoc,
  CanvasNode,
  ChatDoc,
  HostState,
  NoteDoc,
  PluginFlags,
  ProjectDoc,
  ProjectFile,
  ProviderId,
  RoomDoc,
  Settings,
  SettingsPublic,
  ColorMode,
  ThemeId,
} from "@/lib/types";
import { COLOR_MODES, THEME_IDS } from "@/lib/types";
import { HOST_VERSION } from "@/lib/version";
import { checkUpdates } from "@/lib/updates";
import { cliAgentsEnabled } from "@/lib/agent/cli";
import { cliStatus } from "@/lib/terminal";
import { pageChat, pageRoom } from "@/lib/paging";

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

const MAIN_CANVASES = ["workspace", "studio"];

export function ensureVault(): string {
  const dest = vaultRoot();
  if (!fs.existsSync(path.join(dest, "settings.json"))) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(seedRoot(), dest, { recursive: true });
  }
  removeSampleContent(dest);
  return dest;
}

/**
 * Empties the vault back to the starting seed. Sign-ins in accounts.json are kept, and
 * project folders that live elsewhere on this computer are never touched.
 */
export function resetVault(): string {
  const dest = vaultRoot();
  const accountsFile = path.join(dest, "accounts.json");
  const accounts = fs.existsSync(accountsFile) ? fs.readFileSync(accountsFile) : null;
  const connectorsFile = path.join(dest, "connectors.json");
  const connectors = fs.existsSync(connectorsFile) ? fs.readFileSync(connectorsFile) : null;
  // Build the replacement beside the vault first, so a failure while building leaves the old vault in place.
  const fresh = `${dest}.new-${process.pid}`;
  const old = `${dest}.old-${process.pid}`;
  fs.rmSync(fresh, { recursive: true, force: true });
  fs.rmSync(old, { recursive: true, force: true });
  try {
    fs.cpSync(seedRoot(), fresh, { recursive: true });
    removeSampleContent(fresh);
    if (accounts) fs.writeFileSync(path.join(fresh, "accounts.json"), accounts, { mode: 0o600 });
    if (connectors) fs.writeFileSync(path.join(fresh, "connectors.json"), connectors, { mode: 0o600 });
  } catch (error) {
    fs.rmSync(fresh, { recursive: true, force: true });
    throw error;
  }
  if (fs.existsSync(dest)) fs.renameSync(dest, old);
  try {
    fs.renameSync(fresh, dest);
  } catch (error) {
    if (fs.existsSync(old)) fs.renameSync(old, dest);
    fs.rmSync(fresh, { recursive: true, force: true });
    throw error;
  }
  fs.rmSync(old, { recursive: true, force: true });
  return dest;
}

/** Writes through a temporary file and renames it, so a crash mid-write never leaves half a file behind. */
function writeAtomic(file: string, contents: string, mode?: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, contents, mode === undefined ? undefined : { mode });
    fs.renameSync(temp, file);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

/** Reads every file in a folder as JSON, leaving out any that is unreadable so one bad file cannot break the app. */
function readEach<T>(folder: string, suffix: string, relative: (name: string) => string): T[] {
  const dir = inside(ensureVault(), folder);
  if (!fs.existsSync(dir)) return [];
  const out: T[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(suffix)) continue;
    try {
      out.push(readJson<T>(relative(name)));
    } catch {
      // A damaged file is skipped; it stays on disk for the person to inspect.
    }
  }
  return out;
}

export function readJson<T>(relativePath: string): T {
  const file = inside(ensureVault(), relativePath);
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

export function writeJson(relativePath: string, value: unknown, mode?: number): void {
  const file = inside(ensureVault(), relativePath);
  writeAtomic(file, JSON.stringify(value, null, 2) + "\n", mode);
}

export function readText(relativePath: string): string {
  return fs.readFileSync(inside(ensureVault(), relativePath), "utf8");
}

export function writeText(relativePath: string, contents: string): void {
  writeAtomic(inside(ensureVault(), relativePath), contents);
}

export function readSettings(): Settings {
  let raw: Partial<Settings> = {};
  try {
    raw = readJson<Partial<Settings>>("settings.json");
  } catch {
    // A damaged settings file falls back to the defaults instead of stopping the app.
  }
  return {
    provider: isProvider(raw.provider) ? raw.provider : "local",
    compatibleBaseUrl: raw.compatibleBaseUrl || "",
    compatibleModel: raw.compatibleModel || "",
    compatibleKey: raw.compatibleKey || "",
    plugins: { ...DEFAULT_PLUGINS, ...raw.plugins },
    updateFeedUrl: raw.updateFeedUrl || "",
    theme: isTheme(raw.theme) ? raw.theme : "phosphor",
    colorMode: isColorMode(raw.colorMode) ? raw.colorMode : "system",
    worktrees: raw.worktrees === true,
    codexNetwork: raw.codexNetwork !== false,
  };
}

export function publicSettings(settings: Settings): SettingsPublic {
  const { compatibleKey, ...rest } = settings;
  return { ...rest, hasKey: compatibleKey.length > 0 };
}

export function saveSettings(patch: Partial<Settings> & { compatibleKey?: string; clearKey?: boolean }): Settings {
  const current = readSettings();
  const next: Settings = {
    ...current,
    provider: isProvider(patch.provider) ? patch.provider : current.provider,
    compatibleBaseUrl: patch.compatibleBaseUrl ?? current.compatibleBaseUrl,
    compatibleModel: patch.compatibleModel ?? current.compatibleModel,
    plugins: { ...current.plugins, ...patch.plugins },
    updateFeedUrl: patch.updateFeedUrl ?? current.updateFeedUrl,
    theme: isTheme(patch.theme) ? patch.theme : current.theme,
    colorMode: isColorMode(patch.colorMode) ? patch.colorMode : current.colorMode,
    worktrees: typeof patch.worktrees === "boolean" ? patch.worktrees : current.worktrees,
    codexNetwork: typeof patch.codexNetwork === "boolean" ? patch.codexNetwork : current.codexNetwork,
    compatibleKey: current.compatibleKey,
  };
  if (patch.clearKey === true) next.compatibleKey = "";
  else if (patch.compatibleKey && patch.compatibleKey !== "••••••••") {
    next.compatibleKey = patch.compatibleKey;
  }
  // The file can hold an API key, so only the person's own account may read it.
  writeJson("settings.json", next, 0o600);
  return next;
}

export function listCanvases(): { id: string; name: string }[] {
  return readEach<CanvasDoc>("canvases", ".json", (name) => `canvases/${name}`)
    .map((doc) => ({ id: doc.id, name: doc.name }))
    .sort((a, b) => Number(isMain(b.id)) - Number(isMain(a.id)) || a.name.localeCompare(b.name));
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

/**
 * A window that is answering is written to disk at most every couple of seconds, not on every
 * 300 ms tick: the newest copy lives in memory (shared by every route) and is what readers see.
 * Finished windows are written straight away. Recently changed copies are kept for a minute so the
 * live endpoint can hand the final state to a page that polls.
 */
type LiveEntry = { doc: ChatDoc; at: number; persisted: number };
const liveShared = globalThis as { __agenticRoomLive?: Map<string, LiveEntry> };
const liveChats = (liveShared.__agenticRoomLive ??= new Map<string, LiveEntry>());
const PERSIST_EVERY_MS = 2000;
const KEEP_LIVE_MS = 60_000;

function liveKey(id: string): string {
  return `${vaultRoot()}::${safeId(id)}`;
}

function pruneLive(now: number): void {
  for (const [key, entry] of liveChats) if (entry.doc.status !== "working" && now - entry.at > KEEP_LIVE_MS) liveChats.delete(key);
}

export function listChats(): ChatDoc[] {
  const chats = readEach<ChatDoc>("chats", ".json", (name) => `chats/${name}`);
  return chats.map((chat) => {
    const entry = liveChats.get(liveKey(chat.id));
    return entry && entry.doc.status === "working" ? entry.doc : chat;
  });
}

export function readChat(id: string): ChatDoc {
  const entry = liveChats.get(liveKey(id));
  // The file is the authority on whether the window still exists; the memory copy only holds newer words.
  if (entry && entry.doc.status === "working" && fs.existsSync(inside(ensureVault(), `chats/${safeId(id)}.json`))) return entry.doc;
  return readJson<ChatDoc>(`chats/${safeId(id)}.json`);
}

export function writeChat(chat: ChatDoc): void {
  const key = liveKey(chat.id);
  const now = Date.now();
  const previous = liveChats.get(key);
  if (chat.status === "working") {
    const persist = !previous || previous.doc.status !== "working" || now - previous.persisted >= PERSIST_EVERY_MS;
    if (persist) writeJson(`chats/${safeId(chat.id)}.json`, chat);
    liveChats.set(key, { doc: chat, at: now, persisted: persist ? now : previous!.persisted });
    return;
  }
  writeJson(`chats/${safeId(chat.id)}.json`, chat);
  liveChats.set(key, { doc: chat, at: now, persisted: now });
  pruneLive(now);
}

/** Windows (as of now, newest copy) that changed at or after a moment, for the page's quick poll. */
export function chatsChangedSince(since: number): ChatDoc[] {
  pruneLive(Date.now());
  const prefix = `${vaultRoot()}::`;
  const out: ChatDoc[] = [];
  for (const [key, entry] of liveChats) if (key.startsWith(prefix) && entry.at >= since) out.push(entry.doc);
  return out;
}

/** Rooms whose files changed at or after a moment. */
export function roomsChangedSince(since: number): RoomDoc[] {
  const dir = inside(ensureVault(), "rooms");
  if (!fs.existsSync(dir)) return [];
  const out: RoomDoc[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      if (fs.statSync(path.join(dir, name)).mtimeMs < since) continue;
      out.push(readJson<RoomDoc>(`rooms/${name}`));
    } catch {
      // Skipped, as in listRooms.
    }
  }
  return out;
}

export function listRooms(): RoomDoc[] {
  return readEach<RoomDoc>("rooms", ".json", (name) => `rooms/${name}`);
}

export function readRoom(id: string): RoomDoc {
  return readJson<RoomDoc>(`rooms/${safeId(id)}.json`);
}

export function writeRoom(room: RoomDoc): void {
  writeJson(`rooms/${safeId(room.id)}.json`, room);
}

export function removeRoom(id: string): void {
  fs.rmSync(inside(ensureVault(), `rooms/${safeId(id)}.json`), { force: true });
}

/** Deletes an agent window, its cards on every canvas, the flows through them, and any pairing with it. */
export function removeChat(id: string): void {
  const chat = readChat(id);
  liveChats.delete(liveKey(chat.id));
  for (const other of listChats()) {
    if (other.id !== chat.id && other.partner === chat.id) writeChat({ ...other, partner: undefined });
  }
  for (const { id: canvasId } of listCanvases()) {
    const canvas = readCanvas(canvasId);
    const gone = new Set(canvas.nodes.filter((node) => node.kind === "chat" && node.chatId === chat.id).map((node) => node.id));
    if (gone.size === 0) continue;
    canvas.nodes = canvas.nodes.filter((node) => !gone.has(node.id));
    canvas.edges = canvas.edges.filter((edge) => !gone.has(edge.from) && !gone.has(edge.to));
    writeJson(`canvases/${canvas.id}.json`, canvas);
  }
  for (const room of listRooms()) {
    if (room.members.includes(chat.id)) writeRoom({ ...room, members: room.members.filter((member) => member !== chat.id) });
  }
  fs.rmSync(inside(ensureVault(), `chats/${safeId(chat.id)}.json`), { force: true });
}

export function listProjects(): ProjectDoc[] {
  const root = inside(ensureVault(), "projects");
  if (!fs.existsSync(root)) return [];
  const projects: ProjectDoc[] = [];
  for (const name of fs.readdirSync(root)) {
    const marker = path.join(root, name, "project.json");
    if (!fs.existsSync(marker)) continue;
    try {
      projects.push(readJson<ProjectDoc>(`projects/${name}/project.json`));
    } catch {
      // A damaged project file is skipped.
    }
  }
  return projects;
}

/** Absolute folder that holds a project's files: a folder on this computer, or one inside the vault. */
export function projectRoot(project: ProjectDoc): string {
  if (project.path) return path.resolve(project.path);
  return inside(ensureVault(), project.folder);
}

const SKIPPED_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build", "out", "target", "__pycache__", ".venv", "venv"]);
const MAX_LISTED_FILES = 400;
const MAX_VISITED_DIRS = 2000;

/**
 * The state is asked for every second or so while an agent works. Those polls may reuse a project's
 * file list for a moment; every other request (after the app itself changes a file) scans afresh.
 */
const FILES_KEEP_MS = 2000;
const filesShared = globalThis as { __agenticRoomFiles?: Map<string, { at: number; files: ProjectFile[] }> };
const filesCache = (filesShared.__agenticRoomFiles ??= new Map<string, { at: number; files: ProjectFile[] }>());

export function projectFiles(project: ProjectDoc, allowCached = false): ProjectFile[] {
  const key = `${vaultRoot()}::${project.id}::${project.path || ""}`;
  const cached = filesCache.get(key);
  if (allowCached && cached && Date.now() - cached.at < FILES_KEEP_MS) return cached.files;
  const files = scanProjectFiles(project);
  filesCache.set(key, { at: Date.now(), files });
  return files;
}

function scanProjectFiles(project: ProjectDoc): ProjectFile[] {
  const folder = projectRoot(project);
  const files: ProjectFile[] = [];
  if (!fs.existsSync(folder)) return files;
  walk(folder, folder, (relative) => {
    if (!project.path && relative === "project.json") return;
    files.push({ projectId: project.id, path: relative, name: relative });
  }, { depth: 0, max: MAX_LISTED_FILES, count: { value: 0 }, dirs: { value: 0 } });
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

/** Registers a folder on this computer as a project, or makes a new empty project inside the vault. */
export function addProject(input: { path?: string; name?: string }): ProjectDoc {
  const vault = ensureVault();
  const wanted = (input.path || "").trim();
  let absolute: string | undefined;
  if (wanted) {
    if (wanted.includes("\0") || !path.isAbsolute(wanted)) {
      throw new Error("Use the folder's full path, such as C:\\Users\\you\\code\\my-app or /Users/you/code/my-app.");
    }
    absolute = path.resolve(wanted);
    if (absolute === path.parse(absolute).root) throw new Error("Pick a project folder, not the whole drive.");
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isDirectory()) {
      throw new Error("That folder does not exist on this computer.");
    }
    const existing = listProjects().find((item) => item.path && path.resolve(item.path) === absolute);
    if (existing) return existing;
  }
  const name = ((input.name || "").trim() || (absolute ? path.basename(absolute) : "") || "New project").slice(0, 60);
  const base = slugify(name) || "project";
  let id = base;
  for (let n = 2; fs.existsSync(path.join(vault, "projects", id)); n += 1) id = `${base}-${n}`.slice(0, 40);
  const project: ProjectDoc = {
    id,
    name,
    folder: `projects/${id}`,
    summary: absolute || "A new folder inside the vault.",
    ...(absolute ? { path: absolute } : {}),
  };
  writeJson(`projects/${id}/project.json`, project);
  return project;
}

/** Turns "Allow git and gh" on or off for one project. */
export function setProjectAllowGit(id: string, allow: boolean): ProjectDoc {
  const project = listProjects().find((item) => item.id === safeId(id));
  if (!project) throw new Error("That project is not in the list.");
  const next: ProjectDoc = { ...project };
  if (allow) next.allowGit = true;
  else delete next.allowGit;
  writeJson(`projects/${project.id}/project.json`, next);
  return next;
}

/** Takes a project off the list. A folder elsewhere on this computer is left exactly as it is. */
export function removeProject(id: string): void {
  const project = listProjects().find((item) => item.id === safeId(id));
  if (!project) throw new Error("That project is not in the list.");
  const marker = inside(ensureVault(), `projects/${project.id}/project.json`);
  if (project.path) fs.rmSync(marker, { force: true });
  else fs.rmSync(inside(ensureVault(), project.folder), { recursive: true, force: true });
  for (const chat of listChats()) {
    if (chat.projectId !== project.id) continue;
    writeChat({ ...chat, projectId: null });
  }
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

export function listNotes(): NoteDoc[] {
  const dir = inside(ensureVault(), "notes");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .map((name) => {
      let body = "";
      try {
        body = readText(`notes/${name}`);
      } catch {
        return { path: `notes/${name}`, title: name.replace(/\.md$/, ""), body: "" };
      }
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

/** Short ids stay readable; long ones keep a hash of the full pair so two long ids with one prefix cannot collide. */
function edgeId(from: string, to: string): string {
  const full = `edge-${from}-${to}`;
  if (full.length <= 48) return full;
  return `${full.slice(0, 39)}-${createHash("sha1").update(full).digest("hex").slice(0, 8)}`;
}

export function addEdge(canvasId: string, from: string, to: string): CanvasDoc {
  const canvas = readCanvas(canvasId);
  if (from === to) throw new Error("A flow needs two different chats.");
  const source = canvas.nodes.find((node) => node.id === from && node.kind === "chat");
  const target = canvas.nodes.find((node) => node.id === to && node.kind === "chat");
  if (!source || !target) throw new Error("Flows join two agent chats.");
  if (!canvas.edges.some((edge) => edge.from === from && edge.to === to)) {
    canvas.edges.push({ id: edgeId(from, to), from, to });
  }
  writeJson(`canvases/${canvas.id}.json`, canvas);
  return canvas;
}

export async function readState(canvasId?: string, options: { poll?: boolean } = {}): Promise<HostState> {
  ensureVault();
  const canvases = listCanvases();
  const selected = canvases.some((item) => item.id === canvasId)
    ? canvasId!
    : canvases.find((item) => isMain(item.id))?.id || canvases[0]?.id;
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
    chats: listChats().map(pageChat),
    rooms: listRooms().map(pageRoom),
    projects,
    projectFiles: projects.flatMap((project) => projectFiles(project, options.poll)),
    notes: listNotes(),
    update: await checkUpdates(),
    clis: cliStatus(),
    cliAgents: cliAgentsEnabled(),
  };
}

function walk(
  dir: string,
  root: string,
  visit: (relative: string) => void,
  limits: { depth: number; max: number; count: { value: number }; dirs: { value: number } },
): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (limits.count.value >= limits.max) return;
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (limits.depth >= 6 || SKIPPED_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
      // Every folder visited counts toward a budget, so a tree of empty folders cannot make the scan run on.
      if (limits.dirs.value >= MAX_VISITED_DIRS) return;
      limits.dirs.value += 1;
      walk(absolute, root, visit, { ...limits, depth: limits.depth + 1 });
      // An empty folder would otherwise be invisible, so a new folder shows up as "name/". It counts like a file.
      if (limits.count.value < limits.max && isEmptyDir(absolute)) {
        limits.count.value += 1;
        visit(`${path.relative(root, absolute).replace(/\\/g, "/")}/`);
      }
      continue;
    }
    if (!entry.isFile()) continue;
    limits.count.value += 1;
    visit(path.relative(root, absolute).replace(/\\/g, "/"));
  }
}

function isEmptyDir(dir: string): boolean {
  try {
    return fs.readdirSync(dir).length === 0;
  } catch {
    return false;
  }
}

function isMain(id: string): boolean {
  return MAIN_CANVASES.includes(id);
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

const SAMPLE_CHATS = ["pricing", "changelog", "desk"];
const SAMPLE_NOTES = ["notes/welcome.md", "notes/field.md"];
const SAMPLE_CARDS = ["cards/friday-launch.html"];

/**
 * Vaults made before 0.2.3 started with the Northline sample: a trail-journal project, three
 * sample conversations, notes, a card, and a second canvas. Clear them out once, so an
 * existing install opens to the same empty workspace a new one does. Anything the person
 * made themselves is kept.
 */
export function removeSampleContent(dest: string): void {
  const metaFile = path.join(dest, "meta.json");
  let meta: { seed?: number } = {};
  try {
    meta = JSON.parse(fs.readFileSync(metaFile, "utf8")) as { seed?: number };
  } catch {
    meta = {};
  }
  if ((meta.seed || 0) >= 2) return;

  const removedChats = new Set<string>();
  for (const id of SAMPLE_CHATS) {
    const file = path.join(dest, "chats", `${id}.json`);
    if (fs.existsSync(file)) {
      fs.rmSync(file, { force: true });
      removedChats.add(id);
    }
  }
  const sampleProject = path.join(dest, "projects", "northline");
  fs.rmSync(sampleProject, { recursive: true, force: true });
  for (const relative of [...SAMPLE_NOTES, ...SAMPLE_CARDS]) fs.rmSync(path.join(dest, relative), { force: true });

  const canvasDir = path.join(dest, "canvases");
  if (fs.existsSync(canvasDir)) {
    const fieldNotes = path.join(canvasDir, "field-notes.json");
    if (fs.existsSync(fieldNotes)) {
      try {
        const doc = JSON.parse(fs.readFileSync(fieldNotes, "utf8")) as CanvasDoc;
        const own = doc.nodes.filter((node) => !isSampleNode(node, removedChats));
        if (own.length === 0) fs.rmSync(fieldNotes, { force: true });
      } catch {
        // Leave a damaged canvas file alone.
      }
    }
    for (const name of fs.readdirSync(canvasDir)) {
      if (!name.endsWith(".json")) continue;
      const file = path.join(canvasDir, name);
      let doc: CanvasDoc;
      try {
        doc = JSON.parse(fs.readFileSync(file, "utf8")) as CanvasDoc;
      } catch {
        continue;
      }
      const kept = doc.nodes.filter((node) => !isSampleNode(node, removedChats));
      const keptIds = new Set(kept.map((node) => node.id));
      doc.nodes = kept;
      doc.edges = doc.edges.filter((edge) => keptIds.has(edge.from) && keptIds.has(edge.to));
      if (doc.id === "studio" && doc.name === "Studio") doc.name = "Workspace";
      fs.writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
    }
    if (fs.readdirSync(canvasDir).filter((name) => name.endsWith(".json")).length === 0) {
      fs.cpSync(path.join(seedRoot(), "canvases"), canvasDir, { recursive: true });
    }
  }
  fs.writeFileSync(metaFile, JSON.stringify({ ...meta, seed: 2 }, null, 2) + "\n");
}

function isSampleNode(node: CanvasNode, removedChats: Set<string>): boolean {
  if (node.chatId && removedChats.has(node.chatId)) return true;
  if (node.projectId === "northline") return true;
  if (node.notePath && SAMPLE_NOTES.includes(node.notePath)) return true;
  if (node.cardPath && SAMPLE_CARDS.includes(node.cardPath)) return true;
  return false;
}

function isColorMode(value: unknown): value is ColorMode {
  return typeof value === "string" && (COLOR_MODES as readonly string[]).includes(value);
}

function isTheme(value: unknown): value is ThemeId {
  return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value);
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
