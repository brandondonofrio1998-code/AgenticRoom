import { isAgent } from "@/lib/accounts/secrets";
import { isRunning, stopCliAgent } from "@/lib/agent/cli-run";
import { jsonError } from "@/lib/http";
import { sameOrigin } from "@/lib/origin";
import { listCanvases, readCanvas, readChat, readState, removeChat, writeChat, writeJson } from "@/lib/vault";
import type { ChatDoc } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return jsonError(new Error("That request did not come from AgenticRoom."), 403);
    const body = await request.json();
    const chat = readChat(String(body.chatId || ""));
    if ("title" in body) {
      const title = cleanTitle(body.title);
      if (!title) throw new Error("Give the window a name.");
      writeChat({ ...chat, title });
      // The canvas keeps its own copy of the title, so rename it there too.
      for (const { id } of listCanvases()) {
        const canvas = readCanvas(id);
        let touched = false;
        for (const node of canvas.nodes) {
          if (node.kind === "chat" && node.chatId === chat.id && node.title !== title) {
            node.title = title;
            touched = true;
          }
        }
        if (touched) writeJson(`canvases/${canvas.id}.json`, canvas);
      }
      return Response.json(await readState(String(body.canvasId || "")));
    }
    if ("partner" in body) {
      setPartner(chat.id, typeof body.partner === "string" && body.partner ? body.partner : null);
      return Response.json(await readState(String(body.canvasId || "")));
    }
    if (isRunning(chat.id)) throw new Error("Wait for the agent in this window to finish, or stop it, before switching accounts.");
    if (body.agent === null || body.agent === "") delete chat.agent;
    else if (isAgent(body.agent)) chat.agent = body.agent;
    else throw new Error("Unknown account.");
    if (chat.session && chat.session.agent !== chat.agent) delete chat.session;
    writeChat(chat);
    return Response.json(await readState(String(body.canvasId || "")));
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    if (!sameOrigin(request)) return jsonError(new Error("That request did not come from AgenticRoom."), 403);
    const body = await request.json();
    const id = String(body.chatId || "");
    readChat(id);
    if (isRunning(id)) stopCliAgent(id);
    removeChat(id);
    return Response.json(await readState(String(body.canvasId || "")));
  } catch (error) {
    return jsonError(error);
  }
}

function cleanTitle(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 48);
}

function load(id: string): ChatDoc | null {
  try {
    return readChat(id);
  } catch {
    return null;
  }
}

/** Pairing is mutual: each window names the other, and ending it clears both sides. */
function setPartner(id: string, next: string | null): void {
  if (next === id) throw new Error("A window cannot work with itself.");
  const chat = readChat(id);
  const partner = next ? readChat(next) : null;
  const release = (other: ChatDoc | null, from: string) => {
    if (other && other.partner === from) writeChat({ ...other, partner: undefined });
  };
  release(chat.partner ? load(chat.partner) : null, id);
  release(partner?.partner ? load(partner.partner) : null, partner?.id || "");
  const mine = readChat(id);
  if (partner) {
    writeChat({ ...mine, partner: partner.id });
    writeChat({ ...readChat(partner.id), partner: id });
  } else {
    delete mine.partner;
    writeChat(mine);
  }
}
