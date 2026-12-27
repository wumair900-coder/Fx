import { userFromRequest } from "@/lib/auth";
import { createJournalEntry, listJournal } from "@/lib/journal";

export async function GET(request: Request) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  try {
    const entries = await listJournal(user.id);
    return Response.json({ entries });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load journal";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  try {
    const body = await request.json();
    const entry = await createJournalEntry(user.id, body);
    return Response.json({ ok: true, entry });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save journal entry";
    return Response.json({ error: message }, { status: 400 });
  }
}
