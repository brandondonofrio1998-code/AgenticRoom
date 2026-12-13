import { jsonError } from "@/lib/http";
import { previewFile, previewResponse } from "@/lib/preview";

export const dynamic = "force-dynamic";

/** Serves a project's files at a path that keeps their folders, so a page's relative links work. */
export async function GET(_request: Request, context: { params: Promise<{ project: string; path: string[] }> }) {
  try {
    const { project, path: parts } = await context.params;
    const found = previewFile(project, (parts || []).join("/"));
    return previewResponse(found.body, found.type);
  } catch (error) {
    return jsonError(error, 404);
  }
}
