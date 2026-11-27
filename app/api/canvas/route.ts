import { jsonError } from "@/lib/http";
import { saveLayout } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function PUT(request: Request) {
  try {
    const body = await request.json();
    const canvas = saveLayout({
      id: String(body.id || ""),
      pan: body.pan || { x: 0, y: 0 },
      zoom: Number(body.zoom),
      nodes: Array.isArray(body.nodes) ? body.nodes : [],
    });
    return Response.json({ canvas });
  } catch (error) {
    return jsonError(error);
  }
}
