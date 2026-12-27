import { requireAdmin } from "@/lib/access";
import { deleteChatMessage, listRecentChatForAdmin } from "@/lib/chat";

export async function GET(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response) return gate.response;
  try {
    const messages = await listRecentChatForAdmin();
    return Response.json({ messages });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load chat";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as { messageId?: string };
    if (!body.messageId) return Response.json({ error: "messageId is required" }, { status: 400 });
    const result = await deleteChatMessage(body.messageId, gate.user);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete message";
    return Response.json({ error: message }, { status: 400 });
  }
}
