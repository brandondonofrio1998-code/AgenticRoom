import { jsonError } from "@/lib/http";
import { inside } from "@/lib/paths";
import { runAllowed } from "@/lib/terminal";
import { listProjects, vaultRoot } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const command = String(body.command || "");
    const project = listProjects().find((item) => item.id === body.projectId);
    if (!project) throw new Error("Pick a project first.");
    const result = await runAllowed(command, inside(vaultRoot(), project.folder));
    return Response.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
