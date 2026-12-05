import fs from "node:fs";
import { jsonError } from "@/lib/http";
import { foreignRequest } from "@/lib/origin";
import { openInDefaultApp, openInFileManager } from "@/lib/open-path";
import { findProject, isProgramFile, projectTarget } from "@/lib/project-files";

export const dynamic = "force-dynamic";

/**
 * Finds where a project (or one of its files) lives on this computer, so the person can show it in
 * Finder or Explorer, open it in its own app, or copy its path. The installed app does the showing
 * itself; `open: "reveal" | "app"` is for a browser session, where this server runs on the same
 * computer and does it for them.
 */
export async function POST(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const body = await request.json();
    const project = findProject(body.project);
    const file = String(body.file || "");
    const target = projectTarget(project, file);
    if (!fs.existsSync(target)) throw new Error(file ? "That file is no longer in the project." : "That project folder is missing.");
    const folder = fs.statSync(target).isDirectory();
    if (body.open === "reveal") openInFileManager(target, folder);
    if (body.open === "app") {
      if (!folder && isProgramFile(target)) throw new Error("AgenticRoom does not launch programs. Use Show in folder to find it.");
      openInDefaultApp(target);
    }
    return Response.json({ path: target, isFolder: folder, program: !folder && isProgramFile(target) });
  } catch (error) {
    return jsonError(error);
  }
}
