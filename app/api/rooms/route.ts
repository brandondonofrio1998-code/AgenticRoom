import { randomUUID } from "crypto";
import { loadImages, toRefs, type LoadedImage } from "@/lib/attachments";
import { accountName, isConnected } from "@/lib/accounts/connect";
import { ChatBusyError, NotSignedInError, runAgent } from "@/lib/agent/run";
import { CliAgentError, isRunning } from "@/lib/agent/cli-run";
import { isCliAgent } from "@/lib/agent/cli";
import { jsonError } from "@/lib/http";
import { sameOrigin } from "@/lib/origin";
import { MESSAGE_CHARS, roomPrompt, shownTurn, type Speaker } from "@/lib/rooms";
import type { ChatDoc, RoomDoc } from "@/lib/types";
import { listChats, listProjects, listRooms, projectRoot, readChat, readRoom, readSettings, readState, removeRoom, writeRoom } from "@/lib/vault";

export const dynamic = "force-dynamic";

const clean = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Conversations. One endpoint, several small actions:
 * create, rename, set members, say (the person speaks), turn (one member answers).
 */
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return jsonError(new Error("That request did not come from AgenticRoom."), 403);
    const body = await request.json();
    const canvasId = String(body.canvasId || "");
    const done = async () => Response.json(await readState(canvasId));

    if (body.action === "create") {
      const projects = listProjects();
      const project = body.projectId === undefined ? projects[0] || null : projects.find((item) => item.id === body.projectId) || null;
      const room: RoomDoc = {
        id: randomUUID().slice(0, 8),
        title: clean(body.title, 48) || `Conversation ${listRooms().length + 1}`,
        projectId: project?.id ?? null,
        members: validMembers(body.members),
        messages: [],
      };
      writeRoom(room);
      return Response.json({ ...(await readState(canvasId)), createdRoom: room.id });
    }

    const room = readRoom(String(body.roomId || ""));
    if (body.action === "rename") {
      const title = clean(body.title, 48);
      if (!title) throw new Error("Give the conversation a name.");
      writeRoom({ ...room, title });
      return done();
    }
    if (body.action === "project") {
      const project = listProjects().find((item) => item.id === body.projectId) || null;
      writeRoom({ ...room, projectId: project?.id ?? null });
      return done();
    }
    if (body.action === "members") {
      writeRoom({ ...room, members: validMembers(body.members) });
      return done();
    }
    if (body.action === "say") {
      const text = String(body.text || "").trim().slice(0, MESSAGE_CHARS);
      const images = loadImages(body.images);
      if (!text && images.length === 0) throw new Error("Write a message first.");
      room.messages.push({
        id: `m-${randomUUID().slice(0, 8)}`,
        role: "user",
        text: text || "(a picture)",
        at: new Date().toISOString(),
        ...(images.length ? { images: toRefs(images) } : {}),
      });
      writeRoom(room);
      return done();
    }
    if (body.action === "turn") {
      await takeTurn(room, String(body.chatId || ""), canvasId);
      return done();
    }
    throw new Error("Unknown conversation action.");
  } catch (error) {
    if (error instanceof CliAgentError) return Response.json({ error: error.message, code: error.code }, { status: 409 });
    if (error instanceof ChatBusyError) return Response.json({ error: error.message, code: "busy" }, { status: 409 });
    if (error instanceof NotSignedInError) return Response.json({ error: error.message, code: "not_signed_in" }, { status: 409 });
    return jsonError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    if (!sameOrigin(request)) return jsonError(new Error("That request did not come from AgenticRoom."), 403);
    const body = await request.json();
    const room = readRoom(String(body.roomId || ""));
    removeRoom(room.id);
    return Response.json(await readState(String(body.canvasId || "")));
  } catch (error) {
    return jsonError(error);
  }
}

/** Keeps only windows that exist and have an account, so nobody joins who cannot answer. */
function validMembers(input: unknown): string[] {
  const wanted = Array.isArray(input) ? input.map(String) : [];
  const chats = listChats();
  const out: string[] = [];
  for (const id of wanted) {
    const chat = chats.find((item) => item.id === id);
    if (!chat || out.includes(id)) continue;
    if (!chat.agent) throw new Error(`Choose an account for ${chat.title} before adding it to a conversation.`);
    out.push(id);
  }
  return out;
}

async function takeTurn(room: RoomDoc, chatId: string, canvasId: string): Promise<void> {
  if (!room.members.includes(chatId)) throw new Error("That agent is not in this conversation.");
  const chat = readChat(chatId);
  if (!chat.agent) throw new Error(`Choose an account for ${chat.title} first.`);
  if (isRunning(chat.id)) throw new CliAgentError(`${chat.title} is still working.`, "busy");
  const latest = [...room.messages].reverse().find((message) => message.role === "user");
  if (!latest) throw new Error("Say something first.");
  const chats = listChats();
  const speaker = (item: ChatDoc): Speaker => ({ chatId: item.id, title: item.title, account: accountName(item.agent!) });
  const project = listProjects().find((item) => item.id === (room.projectId || chat.projectId)) || null;
  // The agent works in the room's project, so a window with no project of its own still has a folder.
  // It is for this turn only: the window's own project stays as it was, so direct chats later use that one.
  const prompt = roomPrompt({
    room,
    me: speaker(chat),
    others: room.members.filter((id) => id !== chat.id).flatMap((id) => chats.find((item) => item.id === id) || []).filter((item) => item.agent).map(speaker),
    project: project ? { name: project.name, folder: isCliAgent(chat.agent) ? projectRoot(project) : null } : null,
    canWork: isCliAgent(chat.agent),
    // Claude Code and Codex resume the window's own session, so this is the same agent, with its memory.
    remembers: isCliAgent(chat.agent) && Boolean(chat.session && chat.session.agent === chat.agent),
  });
  if (!isCliAgent(chat.agent) && !isConnected(chat.agent)) {
    throw new NotSignedInError(`${accountName(chat.agent)} is not signed in. Sign in from the agent's window.`);
  }
  // The pictures from the person's newest message go to every agent that answers it.
  let images: LoadedImage[] = [];
  try {
    images = loadImages(latest.images?.map((image) => image.id));
  } catch {
    images = [];
  }
  await runAgent({ chatId: chat.id, canvasId, projectId: project?.id ?? null, prompt, images, shown: shownTurn(room, latest.text), settings: readSettings() });
  const after = readChat(chat.id);
  const reply = [...after.messages].reverse().find((message) => message.role === "assistant");
  const fresh = readRoom(room.id);
  fresh.messages.push({
    id: `m-${randomUUID().slice(0, 8)}`,
    role: "agent",
    text: (reply?.text || "").trim().slice(0, MESSAGE_CHARS) || "(no answer)",
    at: new Date().toISOString(),
    chatId: chat.id,
    title: after.title,
    by: reply?.by || accountName(chat.agent),
    steps: reply?.steps,
  });
  writeRoom(fresh);
}
