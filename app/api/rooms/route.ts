import { randomUUID } from "crypto";
import { loadImages, toRefs, type LoadedImage } from "@/lib/attachments";
import { accountName, isConnected } from "@/lib/accounts/connect";
import { ChatBusyError, NotSignedInError, runAgent } from "@/lib/agent/run";
import { CliAgentError, isRunning } from "@/lib/agent/cli-run";
import { isCliAgent } from "@/lib/agent/cli";
import { agentWorkdir } from "@/lib/agent/worktree";
import { jsonError } from "@/lib/http";
import { sameOrigin } from "@/lib/origin";
import { answeredLatest, clipMessage, decideApprovals, remembersRoom, roomPrompt, shownTurn, type Speaker } from "@/lib/rooms";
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
      const text = clipMessage(String(body.text || ""));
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
    if (body.action === "approve") {
      const message = room.messages.find((item) => item.id === String(body.messageId || ""));
      if (!message || message.role !== "agent" || !message.chatId || !message.approvals) throw new Error("There is nothing waiting for approval there.");
      // One request (itemId) or all that are pending. The rules come from what the agent was actually
      // refused, never from the request. The agent carries on once every request has an answer.
      const decided = decideApprovals(message.approvals, body.decision === "approve", body.itemId === undefined ? undefined : String(body.itemId));
      message.approvals = decided.approvals;
      writeRoom(room);
      if (decided.run) {
        const run = decided.run;
        const note = `The person approved ${run.length === 1 ? "this request" : "these requests"} that you were refused: ${run.map((item) => `${item.label} ${item.detail}`).join("; ")}. They are allowed now. Carry on with what you were doing, and answer briefly.`;
        await takeTurn(room, message.chatId, canvasId, true, { allow: run.map((item) => item.rule), note });
      }
      return done();
    }
    if (body.action === "turn") {
      await takeTurn(room, String(body.chatId || ""), canvasId, body.again === true);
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

async function takeTurn(room: RoomDoc, chatId: string, canvasId: string, again: boolean, approved?: { allow: string[]; note: string }): Promise<void> {
  if (!room.members.includes(chatId)) throw new Error("That agent is not in this conversation.");
  const chat = readChat(chatId);
  if (!chat.agent) throw new Error(`Choose an account for ${chat.title} first.`);
  if (isRunning(chat.id)) throw new CliAgentError(`${chat.title} is still working.`, "busy");
  const latest = [...room.messages].reverse().find((message) => message.role === "user");
  if (!latest) throw new Error("Say something first.");
  // A second click on the same turn must not buy a second answer. "Another round" asks for one on purpose.
  if (!again && answeredLatest(room.messages, chat.id)) return;
  const startedAt = Date.now();
  const chats = listChats();
  const speaker = (item: ChatDoc): Speaker => ({ chatId: item.id, title: item.title, account: accountName(item.agent!) });
  const project = listProjects().find((item) => item.id === (room.projectId || chat.projectId)) || null;
  // The agent works in the room's project, so a window with no project of its own still has a folder.
  // It is for this turn only: the window's own project stays as it was, so direct chats later use that one.
  // With worktrees on, the agent works in its own checkout, so that is the folder the prompt names. The
  // worktree is made here if needed; runCliAgent asks for the same one and finds it.
  const settings = readSettings();
  const mainFolder = project && isCliAgent(chat.agent) ? projectRoot(project) : null;
  const folder = mainFolder && settings.worktrees ? agentWorkdir(mainFolder, chat.id, chat.title).dir : mainFolder;
  const basePrompt = roomPrompt({
    room,
    me: speaker(chat),
    others: room.members.filter((id) => id !== chat.id).flatMap((id) => chats.find((item) => item.id === id) || []).filter((item) => item.agent).map(speaker),
    project: project ? { name: project.name, folder } : null,
    canWork: isCliAgent(chat.agent),
    // Claude Code and Codex resume the window's own session, so this is the same agent, with its memory.
    // It must be the very session that spoke here last: a reset or replaced session has forgotten the room.
    remembers: isCliAgent(chat.agent) && remembersRoom(room.messages, chat.id, chat.session, chat.agent),
    agent: chat.agent,
    worktree: settings.worktrees,
    allowGit: project?.allowGit === true,
  });
  const prompt = approved ? `${approved.note}\n\n${basePrompt}` : basePrompt;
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
  await runAgent({ chatId: chat.id, canvasId, projectId: project?.id ?? null, prompt, images, allow: approved?.allow, shown: approved ? `In “${room.title}”: you approved a request` : shownTurn(room, latest.text), settings });
  const after = readChat(chat.id);
  // Only an answer written during this turn counts; otherwise a failed run would repost the previous one.
  const reply = [...after.messages].reverse().find((message) => message.role === "assistant" && Date.parse(message.at) >= startedAt - 1000);
  let fresh: RoomDoc;
  try {
    fresh = readRoom(room.id);
  } catch {
    // The conversation was deleted while the agent was working. The answer is still in the agent's window.
    return;
  }
  fresh.messages.push({
    id: `m-${randomUUID().slice(0, 8)}`,
    role: "agent",
    text: clipMessage(reply?.text || "") || "(no answer)",
    at: new Date().toISOString(),
    chatId: chat.id,
    title: after.title,
    by: reply?.by || accountName(chat.agent),
    steps: reply?.steps,
    ...(reply?.approvals?.length ? { approvals: reply.approvals } : {}),
    ...(isCliAgent(chat.agent) && after.session?.agent === chat.agent ? { session: after.session.id } : {}),
  });
  try {
    writeRoom(fresh);
  } catch {
    // Deleted between the read and the write; nothing to keep.
  }
}
