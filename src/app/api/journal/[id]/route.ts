import { userFromRequest } from "@/lib/auth";
import { deleteJournalEntry, updateJournalEntry } from "@/lib/journal";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  try {
    const { id } = await context.params;
    const body = await request.json();
    const entry = await updateJournalEntry(user.id, id, body);
    return Response.json({ ok: true, entry });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update journal entry";
    const status = /not found/i.test(message) ? 404 : 400;
    return Response.json({ error: message }, { status });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  try {
    const { id } = await context.params;
    const result = await deleteJournalEntry(user.id, id);
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete journal entry";
    const status = /not found/i.test(message) ? 404 : 400;
    return Response.json({ error: message }, { status });
  }
}
