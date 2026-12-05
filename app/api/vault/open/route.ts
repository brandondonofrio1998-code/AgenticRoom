import { jsonError } from "@/lib/http";
import { openInFileManager } from "@/lib/open-path";
import { foreignRequest } from "@/lib/origin";
import { ensureVault } from "@/lib/vault";

export const dynamic = "force-dynamic";

/** Opens AgenticRoom's data folder (the vault) in Finder or Explorer. The installed app does this itself; this is for a browser session. */
export async function POST(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const path = ensureVault();
    openInFileManager(path, true);
    return Response.json({ path });
  } catch (error) {
    return jsonError(error);
  }
}
