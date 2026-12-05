import fs from "fs";
import path from "path";
import { jsonError } from "@/lib/http";
import { inside, safeId } from "@/lib/paths";
import { listProjects, projectRoot } from "@/lib/vault";

export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".htm": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
};

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const projectId = safeId(url.searchParams.get("project") || "");
    const file = url.searchParams.get("file") || "site/index.html";
    if (file.includes("\0") || path.isAbsolute(file)) {
      throw new Error("That file is not in the project.");
    }
    const project = listProjects().find((item) => item.id === projectId);
    if (!project) throw new Error("That project is not in the vault.");
    const absolute = inside(projectRoot(project), file);
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
      throw new Error("That file is not in the project.");
    }
    const type = TYPES[path.extname(absolute).toLowerCase()] || "text/plain; charset=utf-8";
    return new Response(fs.readFileSync(absolute), {
      headers: {
        "content-type": type,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        // Opened on its own, a project page must not run as AgenticRoom: it gets an empty origin, so it cannot call the app's API.
        "content-security-policy": "sandbox allow-scripts",
      },
    });
  } catch (error) {
    return jsonError(error, 404);
  }
}
