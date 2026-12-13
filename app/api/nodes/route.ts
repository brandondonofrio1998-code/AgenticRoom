import { sitePath } from "@/lib/site-path";
import { randomUUID } from "crypto";
import { isAgent } from "@/lib/accounts/secrets";
import { jsonError } from "@/lib/http";
import { foreignRequest } from "@/lib/origin";
import type { CanvasNode, ChatDoc } from "@/lib/types";
import { pulseCard } from "@/lib/agent/templates";
import {
  addEdge,
  listChats,
  listProjects,
  placeNode,
  readCanvas,
  removeNode,
  writeChat,
  writeJson,
  writeText,
} from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const body = await request.json();
    const canvasId = String(body.canvasId || "");
    const kind = String(body.kind || "chat");
    const projects = listProjects();
    const project = body.projectId === undefined ? projects[0] : projects.find((item) => item.id === body.projectId);
    if (!project && (kind === "terminal" || kind === "web")) throw new Error("Add a project before placing that.");

    if (kind === "edge") {
      const canvas = addEdge(canvasId, String(body.from || ""), String(body.to || ""));
      return Response.json({ canvas });
    }

    const id = randomUUID().slice(0, 8);
    let node: CanvasNode;
    if (kind === "chat") {
      const title = String(body.title || `Agent ${listChats().length + 1}`).slice(0, 48);
      const chat: ChatDoc = {
        id: `chat${id}`,
        title,
        projectId: project?.id || null,
        status: "idle",
        messages: [],
        ...(isAgent(body.agent) && body.agent !== "cursor" ? { agent: body.agent } : {}),
      };
      writeChat(chat);
      node = base(kind, title, {
        chatId: chat.id,
        projectId: project?.id,
        w: 380,
        h: 420,
      });
    } else if (kind === "note") {
      const title = String(body.title || "Note").slice(0, 48);
      const notePath = `notes/note-${id}.md`;
      writeText(notePath, `# ${title}\n\n`);
      node = base(kind, title, { notePath, w: 340, h: 220 });
    } else if (kind === "card") {
      const title = String(body.title || "Project pulse").slice(0, 48);
      const cardPath = `cards/pulse-${id}.html`;
      writeText(cardPath, pulseCard(title, ["Ask an agent to fill this in from the project."]));
      node = base(kind, title, { cardPath, w: 320, h: 240 });
    } else if (kind === "terminal") {
      node = base(kind, "Terminal", { projectId: project?.id, w: 320, h: 260 });
    } else if (kind === "web") {
      const url = body.url
        ? String(body.url)
        : sitePath(String(project?.id), "site/index.html");
      if (body.url && !/^https:\/\//.test(url)) {
        throw new Error("Web cards open https pages, or the project preview.");
      }
      node = base(kind, "Web", { url, projectId: project?.id, w: 360, h: 280 });
    } else {
      throw new Error("Unknown card type.");
    }

    node.id = `node-${id}`;
    const canvas = placeNode(canvasId, node);
    return Response.json({ canvas });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const body = await request.json();
    const title = String(body.title ?? "").replace(/\s+/g, " ").trim().slice(0, 48);
    if (!title) throw new Error("Give the window a name.");
    const canvas = readCanvas(String(body.canvasId || ""));
    const node = canvas.nodes.find((item) => item.id === String(body.nodeId || ""));
    if (!node) throw new Error("That window is not on this canvas.");
    node.title = title;
    writeJson(`canvases/${canvas.id}.json`, canvas);
    return Response.json({ canvas });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const foreign = foreignRequest(request);
    if (foreign) return foreign;
    const body = await request.json();
    const canvas = body.edgeId
      ? dropEdge(String(body.canvasId || ""), String(body.edgeId))
      : removeNode(String(body.canvasId || ""), String(body.nodeId || ""));
    return Response.json({ canvas });
  } catch (error) {
    return jsonError(error);
  }
}

function dropEdge(canvasId: string, edgeId: string) {
  const canvas = readCanvas(canvasId);
  canvas.edges = canvas.edges.filter((edge) => edge.id !== edgeId);
  writeJson(`canvases/${canvas.id}.json`, canvas);
  return canvas;
}

function base(
  kind: CanvasNode["kind"],
  title: string,
  extra: Partial<CanvasNode>,
): CanvasNode {
  return {
    id: "pending",
    kind,
    title,
    x: Number(extra.x) || 0,
    y: Number(extra.y) || 0,
    w: extra.w || 320,
    h: extra.h || 240,
    z: 1,
    ...extra,
  };
}
