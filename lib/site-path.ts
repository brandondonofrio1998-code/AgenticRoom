/**
 * The address of a project file in the preview. The path is part of the URL, so a page's own
 * relative links (styles.css, ../img/a.png) resolve to files in the same project.
 */
export function sitePath(projectId: string, file: string): string {
  return `/api/site/${encodeURIComponent(projectId)}/${file.split("/").map(encodeURIComponent).join("/")}`;
}
