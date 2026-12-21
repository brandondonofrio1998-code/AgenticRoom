import { jsonError } from "@/lib/http";
import { foreignRequest } from "@/lib/origin";
import { addProject, readState, removeProject, setProjectAllowGit } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const body = await request.json();
    const project = addProject({ path: String(body.path || ""), name: String(body.name || "") });
    return Response.json({ project, state: await readState(String(body.canvasId || "")) });
  } catch (error) {
    return jsonError(error);
  }
}

/** Changes a setting of one project. Today that is "Allow git and gh". */
export async function PATCH(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const body = await request.json();
    if (typeof body.allowGit !== "boolean") throw new Error("Nothing to change.");
    setProjectAllowGit(String(body.projectId || ""), body.allowGit);
    return Response.json(await readState(String(body.canvasId || "")));
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const body = await request.json();
    removeProject(String(body.projectId || ""));
    return Response.json(await readState(String(body.canvasId || "")));
  } catch (error) {
    return jsonError(error);
  }
}
