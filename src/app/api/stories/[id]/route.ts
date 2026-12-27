import { requireUser } from "@/lib/access";
import { deleteOwnStory } from "@/lib/stories";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const gate = await requireUser(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const { id } = await context.params;
    const result = await deleteOwnStory(id, gate.user);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete story";
    return Response.json({ error: message }, { status: 400 });
  }
}
