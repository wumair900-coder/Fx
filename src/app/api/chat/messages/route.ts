import { requireUser } from "@/lib/access";
import { userFromRequest } from "@/lib/auth";
import { listChatMessages, postChatMessage } from "@/lib/chat";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const roomId = url.searchParams.get("room") || "GENERAL";
    const after = url.searchParams.get("after");
    const user = await userFromRequest(request);
    const payload = await listChatMessages(roomId, user, after);
    return Response.json(payload);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load messages";
    const status = /membership required|Sign in required/i.test(message) ? 403 : 400;
    return Response.json({ error: message }, { status });
  }
}

export async function POST(request: Request) {
  const gate = await requireUser(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as { roomId?: string; body?: string };
    const message = await postChatMessage(body.roomId || "GENERAL", gate.user, body.body || "");
    return Response.json({ ok: true, message });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not send message";
    const status = /too quickly/i.test(message) ? 429 : /membership required|muted|banned/i.test(message) ? 403 : 400;
    return Response.json({ error: message }, { status });
  }
}
