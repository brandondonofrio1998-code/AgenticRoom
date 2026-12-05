import { readImage, saveImage } from "@/lib/attachments";
import { jsonError } from "@/lib/http";
import { foreignRequest } from "@/lib/origin";

export const dynamic = "force-dynamic";

/** Saves one picture the person attached and returns its id. */
export async function POST(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const form = await request.formData();
    const file = form.get("file");
    if (!file || typeof file === "string") throw new Error("Choose a picture first.");
    const image = saveImage(file.name, new Uint8Array(await file.arrayBuffer()));
    return Response.json({ image });
  } catch (error) {
    return jsonError(error);
  }
}

/** Shows a saved picture in the window. */
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id") || "";
  const found = readImage(id);
  if (!found) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(found.bytes), {
    headers: { "content-type": found.mime, "x-content-type-options": "nosniff", "cache-control": "private, max-age=31536000, immutable" },
  });
}
