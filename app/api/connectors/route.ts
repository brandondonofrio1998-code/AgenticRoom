import { cliAgentsEnabled } from "@/lib/agent/cli";
import { catalogEntry } from "@/lib/connectors/catalog";
import { resolveCatalog, resolveCustom } from "@/lib/connectors/mcp";
import { probe } from "@/lib/connectors/probe";
import { listConnectors } from "@/lib/connectors/public";
import { readConnectors, removeConnector, saveCatalogConnector, saveCustom, setEnabled } from "@/lib/connectors/store";
import { jsonError } from "@/lib/http";
import { sameOrigin } from "@/lib/origin";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(listConnectors());
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return jsonError(new Error("That request did not come from AgenticRoom."), 403);
    if (!cliAgentsEnabled()) throw new Error("Connectors work in the AgenticRoom desktop app.");
    const body = await request.json();
    const action = String(body.action || "");
    const id = String(body.id || "");
    if (action === "save") {
      saveCatalogConnector(id, body.values && typeof body.values === "object" ? body.values : {}, body.enabled !== false);
      return Response.json(listConnectors());
    }
    if (action === "enable") {
      setEnabled(id, body.enabled === true);
      return Response.json(listConnectors());
    }
    if (action === "remove") {
      removeConnector(id);
      return Response.json(listConnectors());
    }
    if (action === "add-custom") {
      saveCustom(body);
      return Response.json(listConnectors());
    }
    if (action === "test") {
      const file = readConnectors();
      const entry = catalogEntry(id);
      const saved = file.servers[id];
      const custom = file.custom.find((item) => item.id === id);
      const server = entry && saved ? resolveCatalog(entry, saved.values) : custom ? resolveCustom(custom) : null;
      if (!server) throw new Error("Connect it first.");
      return Response.json({ result: await probe(server), ...listConnectors() });
    }
    throw new Error("Unknown connector action.");
  } catch (error) {
    return jsonError(error);
  }
}
