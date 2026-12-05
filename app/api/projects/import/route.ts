import { jsonError } from "@/lib/http";
import { foreignRequest } from "@/lib/origin";
import { findProject, importFiles } from "@/lib/project-files";

export const dynamic = "force-dynamic";

/** Copies files dropped onto a project into it. Existing files are never overwritten. */
export async function POST(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const form = await request.formData();
    const files = form.getAll("files").filter((item): item is File => typeof item !== "string");
    const added = await importFiles(findProject(form.get("project")), String(form.get("dir") || ""), files);
    return Response.json({ added });
  } catch (error) {
    return jsonError(error);
  }
}
