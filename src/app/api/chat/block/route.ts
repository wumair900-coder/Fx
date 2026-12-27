import { requireUser } from "@/lib/access";
import { blockUser, listBlocks, unblockUser } from "@/lib/chat";

export async function GET(request: Request) {
  const gate = await requireUser(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const blocks = await listBlocks(gate.user.id);
    return Response.json({ blocks });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load blocks";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const gate = await requireUser(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as { userId?: string };
    const result = await blockUser(gate.user.id, body.userId || "");
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not block user";
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const gate = await requireUser(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as { userId?: string };
    const result = await unblockUser(gate.user.id, body.userId || "");
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not unblock user";
    return Response.json({ error: message }, { status: 400 });
  }
}
