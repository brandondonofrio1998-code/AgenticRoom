import { jsonError } from "@/lib/http";
import { foreignRequest } from "@/lib/origin";
import { deleteNote, renameNote } from "@/lib/notes";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const body = await request.json();
    renameNote(String(body.path || ""), String(body.title || ""));
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const body = await request.json();
    deleteNote(String(body.path || ""));
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
