import fs from "node:fs";
import { jsonError } from "@/lib/http";
import { foreignRequest } from "@/lib/origin";
import { createEntry, findProject, previewFile, projectTarget } from "@/lib/project-files";

export const dynamic = "force-dynamic";

/** What a file looks like for the preview pane: its text, or which viewer to use. */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const project = findProject(url.searchParams.get("project"));
    const file = url.searchParams.get("file") || "";
    if (!file) throw new Error("Pick a file.");
    const target = projectTarget(project, file);
    if (!fs.existsSync(target)) throw new Error("That file is no longer in the project.");
    return Response.json(previewFile(target), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}

/** Makes a new empty file or folder inside a project. */
export async function POST(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const body = await request.json();
    const kind = body.kind === "folder" ? "folder" : "file";
    const path = createEntry(findProject(body.project), kind, body.name, body.dir);
    return Response.json({ path });
  } catch (error) {
    return jsonError(error);
  }
}
