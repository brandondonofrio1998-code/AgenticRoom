import { jsonError } from "@/lib/http";
import { previewFile, previewResponse } from "@/lib/preview";
import { sitePath } from "@/lib/site-path";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const found = previewFile(url.searchParams.get("project") || "", url.searchParams.get("file") || "site/index.html");
    // Older cards link here with the file in the query. Give the page a base so its relative links still find the project.
    if (/^text\/html/.test(found.type)) {
      const dir = found.file.includes("/") ? found.file.slice(0, found.file.lastIndexOf("/") + 1) : "";
      const base = `<base href="${sitePath(found.projectId, dir).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">`;
      const html = found.body.toString("utf8");
      const injected = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (tag) => `${tag}${base}`) : `${base}${html}`;
      return previewResponse(injected, found.type);
    }
    return previewResponse(found.body, found.type);
  } catch (error) {
    return jsonError(error, 404);
  }
}
