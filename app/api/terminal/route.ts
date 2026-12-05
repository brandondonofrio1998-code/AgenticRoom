import { jsonError } from "@/lib/http";
import { foreignRequest } from "@/lib/origin";
import { runAllowed } from "@/lib/terminal";
import { listProjects, projectRoot } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const body = await request.json();
    const command = String(body.command || "");
    const project = listProjects().find((item) => item.id === body.projectId);
    if (!project) throw new Error("Pick a project first.");
    const result = await runAllowed(command, projectRoot(project));
    return Response.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
