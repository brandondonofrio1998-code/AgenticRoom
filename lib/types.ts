export type Step = { label: string; detail: string };

/** Something Claude Code was refused because it needs the person's approval. `rule` is what approving allows. */
export type Approval = { id: string; label: string; detail: string; rule: string; status: "pending" | "approved" | "denied" };

/** A picture attached to a message. The file lives in the vault's attachments folder. */
export type ImageRef = { id: string; name: string; mime: string };

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string;
  steps: Step[];
  /** Who answered: an account name, or "Local worker". Older messages do not have it. */
  by?: string;
  /** Pictures the person attached to this message. */
  images?: ImageRef[];
  /** True while a Claude Code or Codex run is still streaming into this message. */
  live?: boolean;
  /** Requests this run was refused, waiting to be shown to the person. */
  approvals?: Approval[];
};

export type BuiltinAgentId = "claude" | "codex" | "chatgpt" | "grok" | "cursor" | "deepseek" | "gemini" | "kimi";

/** A built-in account, or a model server the person added: `local:<name>` (Ollama, LM Studio, any OpenAI-compatible URL). */
export type AgentId = BuiltinAgentId | `local:${string}`;

export type ChatDoc = {
  id: string;
  title: string;
  projectId: string | null;
  status: "idle" | "working";
  messages: ChatMessage[];
  agent?: AgentId;
  /** Left over from 0.3.0, when two windows could be paired. Conversations replace that; nothing reads it now. */
  partner?: string;
  /** The Claude Code or Codex conversation behind this window, so a follow-up continues it. */
  session?: { agent: AgentId; id: string };
  /** The folder Claude Code or Codex last ran in. A session only resumes in the same folder. */
  workdir?: string;
  /** Set only on what the server sends: how many earlier messages were left out of `messages`. */
  hidden?: number;
};

/** One line of a conversation: what the person said, or what one agent answered. */
export type RoomMessage = {
  id: string;
  role: "user" | "agent";
  text: string;
  at: string;
  /** The agent window that spoke, for role "agent". */
  chatId?: string;
  /** Pictures the person attached, for role "user". */
  images?: ImageRef[];
  /** The window's name and the account behind it, as they were when it spoke. */
  title?: string;
  by?: string;
  steps?: Step[];
  /** The tool session the agent answered from, so a later turn can tell whether it still remembers the room. */
  session?: string;
  /** What the agent was refused, for the person to approve or deny in the room. */
  approvals?: Approval[];
};

/** A conversation: a room where agent windows meet and talk. It is not an agent and has no account. */
export type RoomDoc = {
  id: string;
  title: string;
  projectId: string | null;
  /** Ids of the agent windows taking part. */
  members: string[];
  messages: RoomMessage[];
  /** Set only on what the server sends: how many earlier messages were left out of `messages`. */
  hidden?: number;
};

export type UsageView = {
  remainingPercent: number | null;
  summary: string;
  detail: string;
};

export type AccountPublic = {
  id: AgentId;
  name: string;
  connect: "oauth" | "key" | "cli" | "none" | "endpoint";
  signedIn: boolean;
  accountLabel: string | null;
  models: { id: string; name: string }[];
  model: string | null;
  usage: UsageView;
  waiting: boolean;
  error: string | null;
  /** False when this agent cannot run in this copy of AgenticRoom (Claude Code and Codex run only in the desktop app). */
  available: boolean;
  /** Claude Code and Codex only: whether the command-line tool is installed on this computer. */
  installed?: boolean;
  /** Model servers the person added: where it lives and whether the chosen model can look at pictures. */
  endpoint?: { kind: string; baseUrl: string; local: boolean; vision: boolean; hasKey: boolean };
};

export type NodeKind = "chat" | "note" | "card" | "project" | "terminal" | "web";

export type CanvasNode = {
  id: string;
  kind: NodeKind;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  chatId?: string;
  notePath?: string;
  cardPath?: string;
  projectId?: string;
  url?: string;
};

export type CanvasEdge = {
  id: string;
  from: string;
  to: string;
};

export type CanvasDoc = {
  id: string;
  name: string;
  pan: { x: number; y: number };
  zoom: number;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
};

export type ProjectDoc = {
  id: string;
  name: string;
  /** Vault-relative folder that holds project.json (and the files, for a project made inside the vault). */
  folder: string;
  summary: string;
  /** Absolute path of a folder on this computer. When set, the project's files live there, not in the vault. */
  path?: string;
  /** When true, Claude Code may run `git` and `gh` in this project without asking each time. Off unless the person turns it on. */
  allowGit?: boolean;
};

export type PluginFlags = {
  notes: boolean;
  terminal: boolean;
  web: boolean;
  flows: boolean;
  cards: boolean;
};

export type ProviderId = "local" | "compatible" | "claude" | "codex";

export const THEME_IDS = [
  "phosphor",
  "amber",
  "paper",
  "signal",
  "glass",
  "material",
  "aero",
  "handheld",
  "classic",
  "tiling",
  "yosemite",
] as const;
export type ThemeId = (typeof THEME_IDS)[number];

/** Light, Dark, or follow the computer (System). Layered on whichever theme is picked. */
export const COLOR_MODES = ["system", "light", "dark"] as const;
export type ColorMode = (typeof COLOR_MODES)[number];

export type Settings = {
  provider: ProviderId;
  compatibleBaseUrl: string;
  compatibleModel: string;
  compatibleKey: string;
  plugins: PluginFlags;
  updateFeedUrl: string;
  theme: ThemeId;
  colorMode: ColorMode;
  /** Give each Claude Code or Codex window its own git worktree and branch in a project that is a git repository. */
  worktrees: boolean;
  /** Let commands Codex runs reach the internet (git push, gh, npm install). On by default. */
  codexNetwork: boolean;
};

export type SettingsPublic = Omit<Settings, "compatibleKey"> & { hasKey: boolean };

export type NoteDoc = { path: string; title: string; body: string };

export type ProjectFile = { projectId: string; path: string; name: string };

export type UpdateStatus = {
  current: string;
  latest: string | null;
  notes: string;
  url: string | null;
  state: "current" | "available" | "unreachable";
  checkedAt: string;
};

export type HostState = {
  version: string;
  vaultPath: string;
  settings: SettingsPublic;
  canvases: { id: string; name: string }[];
  canvas: CanvasDoc;
  chats: ChatDoc[];
  rooms: RoomDoc[];
  projects: ProjectDoc[];
  projectFiles: ProjectFile[];
  notes: NoteDoc[];
  update: UpdateStatus;
  clis: { claude: boolean; codex: boolean };
  /** Whether this server may run Claude Code and Codex on this computer (the desktop app). */
  cliAgents: boolean;
};
