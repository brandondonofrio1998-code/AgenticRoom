import { jsonError } from "@/lib/http";
import { addProject, readState, removeProject } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const project = addProject({ path: String(body.path || ""), name: String(body.name || "") });
    return Response.json({ project, state: await readState(String(body.canvasId || "")) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const body = await request.json();
    removeProject(String(body.projectId || ""));
    return Response.json(await readState(String(body.canvasId || "")));
  } catch (error) {
    return jsonError(error);
  }
}
