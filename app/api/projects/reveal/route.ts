import { spawn } from "node:child_process";
import fs from "node:fs";
import { dirname } from "node:path";
import { jsonError } from "@/lib/http";
import { foreignRequest } from "@/lib/origin";
import { inside, safeId } from "@/lib/paths";
import { listProjects, projectRoot } from "@/lib/vault";

export const dynamic = "force-dynamic";

/**
 * Finds where a project (or one of its files) lives on this computer, so the person can show it in
 * Finder or Explorer. The installed app does the showing itself; `open: true` is for a browser
 * session, where this server runs on the same computer and opens the folder for them.
 */
export async function POST(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const body = await request.json();
    const project = listProjects().find((item) => item.id === safeId(String(body.project || "")));
    if (!project) throw new Error("That project is not in the vault.");
    const root = projectRoot(project);
    const file = String(body.file || "");
    if (file.includes("\0")) throw new Error("That file is not in the project.");
    const target = file ? inside(root, file) : root;
    if (!fs.existsSync(target)) throw new Error(file ? "That file is no longer in the project." : "That project folder is missing.");
    if (body.open === true) openInFileManager(target);
    return Response.json({ path: target, isFolder: fs.statSync(target).isDirectory() });
  } catch (error) {
    return jsonError(error);
  }
}

function openInFileManager(target: string): void {
  const folder = fs.statSync(target).isDirectory();
  let command: string;
  let args: string[];
  if (process.platform === "darwin") {
    command = "open";
    args = folder ? [target] : ["-R", target];
  } else if (process.platform === "win32") {
    command = "explorer.exe";
    args = folder ? [target] : [`/select,${target}`];
  } else {
    command = "xdg-open";
    args = [folder ? target : dirname(target)];
  }
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => undefined);
  child.unref();
}
