import { requireUser } from "@/lib/access";
import { userFromRequest } from "@/lib/auth";
import { listStoryReplies, replyToStory } from "@/lib/stories";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const user = await userFromRequest(request);
    const replies = await listStoryReplies(id, user);
    return Response.json({ replies });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load replies";
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const gate = await requireUser(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const { id } = await context.params;
    const body = (await request.json()) as { body?: string };
    const reply = await replyToStory(id, gate.user, body.body || "");
    return Response.json({ ok: true, reply });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not reply";
    return Response.json({ error: message }, { status: 400 });
  }
}
