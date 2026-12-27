import { requireUser } from "@/lib/access";
import { likeStory, unlikeStory } from "@/lib/stories";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const gate = await requireUser(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const { id } = await context.params;
    const result = await likeStory(id, gate.user);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not like story";
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const gate = await requireUser(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const { id } = await context.params;
    const result = await unlikeStory(id, gate.user.id);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not unlike story";
    return Response.json({ error: message }, { status: 400 });
  }
}
