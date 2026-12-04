/**
 * The connectors AgenticRoom knows how to set up. Each one is a Model Context Protocol (MCP)
 * server that Claude Code and Codex can use while they work. Nothing here is sold or gated:
 * the list is just a convenient way to fill in the same settings a person could type by hand.
 */

export type FieldKind = "secret" | "text" | "folder";

export type Field = {
  key: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  placeholder?: string;
  help?: string;
};

export type Transport =
  /** A program AgenticRoom starts. `{field}` in args or env is replaced by what the person entered. */
  | { type: "stdio"; command: string; args: string[]; env?: Record<string, string> }
  /** A server on the web. `bearer` names the field holding its access token. */
  | { type: "http"; url: string; bearer?: string };

export type Category = "Code" | "Notes" | "Search" | "Browse" | "Data" | "Memory";

export const CATEGORIES: Category[] = ["Code", "Notes", "Search", "Browse", "Data", "Memory"];

export type CatalogEntry = {
  id: string;
  name: string;
  tagline: string;
  about: string;
  category: Category;
  /** Hue (0-360) for the monogram badge. */
  hue: number;
  fields: Field[];
  transport: Transport;
  /** The tool the server is launched with, so the app can say when it is missing. */
  runtime?: "npx" | "uvx";
  docs?: string;
};

export const CATALOG: CatalogEntry[] = [
  {
    id: "github",
    name: "GitHub",
    tagline: "Repos, issues, pull requests, and code search",
    about: "Lets agents read and search repositories, open issues, and work with pull requests through GitHub's own server. Make a token at github.com/settings/tokens and give it only the access you want agents to have.",
    category: "Code",
    hue: 265,
    fields: [
      { key: "token", label: "Personal access token", kind: "secret", required: true, placeholder: "github_pat_…", help: "Kept on this computer, in the vault." },
    ],
    transport: { type: "http", url: "https://api.githubcopilot.com/mcp/", bearer: "token" },
    docs: "https://github.com/github/github-mcp-server",
  },
  {
    id: "obsidian",
    name: "Obsidian",
    tagline: "Read and write notes in your vault",
    about: "Gives agents your Obsidian vault as a folder of Markdown notes: search them, read them, write new ones. No Obsidian plugin is needed, and Obsidian can stay closed.",
    category: "Notes",
    hue: 285,
    fields: [{ key: "vault", label: "Vault folder", kind: "folder", required: true, placeholder: "The folder that holds your notes" }],
    transport: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "{vault}"] },
    runtime: "npx",
    docs: "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem",
  },
  {
    id: "filesystem",
    name: "Files",
    tagline: "Let agents reach one more folder",
    about: "Agents already work inside a project folder. Add this to let them read and write in another one, such as shared docs or a notes folder.",
    category: "Notes",
    hue: 200,
    fields: [{ key: "folder", label: "Folder", kind: "folder", required: true, placeholder: "A folder agents may use" }],
    transport: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "{folder}"] },
    runtime: "npx",
  },
  {
    id: "notion",
    name: "Notion",
    tagline: "Search and edit pages and databases",
    about: "Connects a Notion integration so agents can search, read, and update the pages you share with it. Make an integration at notion.so/profile/integrations and share pages with it.",
    category: "Notes",
    hue: 30,
    fields: [{ key: "token", label: "Integration token", kind: "secret", required: true, placeholder: "ntn_…" }],
    transport: { type: "stdio", command: "npx", args: ["-y", "@notionhq/notion-mcp-server"], env: { NOTION_TOKEN: "{token}" } },
    runtime: "npx",
    docs: "https://github.com/makenotion/notion-mcp-server",
  },
  {
    id: "context7",
    name: "Context7",
    tagline: "Current docs for any library",
    about: "Looks up up-to-date documentation and code examples for the libraries in your project, so agents stop guessing at old APIs. Works without a key.",
    category: "Code",
    hue: 160,
    fields: [],
    transport: { type: "stdio", command: "npx", args: ["-y", "@upstash/context7-mcp"] },
    runtime: "npx",
    docs: "https://github.com/upstash/context7",
  },
  {
    id: "brave-search",
    name: "Brave Search",
    tagline: "Search the web",
    about: "Web and local search for agents. Brave's API has a free tier; get a key at brave.com/search/api.",
    category: "Search",
    hue: 15,
    fields: [{ key: "key", label: "API key", kind: "secret", required: true, placeholder: "BSA…" }],
    transport: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-brave-search"], env: { BRAVE_API_KEY: "{key}" } },
    runtime: "npx",
  },
  {
    id: "fetch",
    name: "Fetch",
    tagline: "Read any web page as clean text",
    about: "Downloads a page and turns it into Markdown that an agent can read. Needs uv, which provides uvx.",
    category: "Browse",
    hue: 220,
    fields: [],
    transport: { type: "stdio", command: "uvx", args: ["mcp-server-fetch"] },
    runtime: "uvx",
  },
  {
    id: "playwright",
    name: "Browser",
    tagline: "Drive a real browser",
    about: "Lets agents open pages, click, fill forms, and take screenshots with Playwright. Good for testing the app they are building.",
    category: "Browse",
    hue: 140,
    fields: [],
    transport: { type: "stdio", command: "npx", args: ["-y", "@playwright/mcp@latest"] },
    runtime: "npx",
    docs: "https://github.com/microsoft/playwright-mcp",
  },
  {
    id: "postgres",
    name: "Postgres",
    tagline: "Read-only questions for a database",
    about: "Lets agents inspect a Postgres database's schema and run read-only queries. Use a connection string for a user with only the access you want to share.",
    category: "Data",
    hue: 210,
    fields: [{ key: "url", label: "Connection string", kind: "secret", required: true, placeholder: "postgresql://user:pass@localhost/db" }],
    transport: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-postgres", "{url}"] },
    runtime: "npx",
  },
  {
    id: "memory",
    name: "Memory",
    tagline: "A knowledge graph agents remember with",
    about: "A small local knowledge graph. Agents can note facts about you and your projects, and recall them in later conversations.",
    category: "Memory",
    hue: 335,
    fields: [],
    transport: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-memory"] },
    runtime: "npx",
  },
  {
    id: "thinking",
    name: "Sequential thinking",
    tagline: "Step-by-step reasoning for hard problems",
    about: "Gives agents a scratchpad for breaking a hard problem into steps, revising them, and branching.",
    category: "Memory",
    hue: 60,
    fields: [],
    transport: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-sequential-thinking"] },
    runtime: "npx",
  },
];

export function catalogEntry(id: string): CatalogEntry | undefined {
  return CATALOG.find((entry) => entry.id === id);
}

/** A server the person typed in by hand. */
export type CustomServer = {
  id: string;
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
};

export const SERVER_ID = /^[a-z][a-z0-9-]{0,30}$/;
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
