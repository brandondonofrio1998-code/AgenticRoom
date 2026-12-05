import fs from "fs";
import path from "path";
import { jsonError } from "@/lib/http";
import { inside } from "@/lib/paths";
import { ensureVault } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const file = new URL(request.url).searchParams.get("file") || "";
    if (!file.startsWith("cards/") || file.includes("..") || !file.endsWith(".html")) {
      throw new Error("Cards are html files in the cards folder.");
    }
    const root = ensureVault();
    const absolute = inside(root, file);
    const cardsDir = inside(root, "cards");
    if (absolute !== cardsDir && !absolute.startsWith(cardsDir + path.sep)) {
      throw new Error("Cards are html files in the cards folder.");
    }
    if (!fs.existsSync(absolute)) throw new Error("That card is not in the vault.");
    return new Response(fs.readFileSync(absolute), {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        // Opened on its own, a project page must not run as AgenticRoom: it gets an empty origin, so it cannot call the app's API.
        "content-security-policy": "sandbox allow-scripts",
      },
    });
  } catch (error) {
    return jsonError(error, 404);
  }
}
