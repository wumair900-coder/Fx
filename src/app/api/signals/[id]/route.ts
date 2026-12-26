import { requireOwner } from "@/lib/auth";
import { sql } from "@/lib/db";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const gate = await requireOwner(request);
  if (gate.response) return gate.response;
  try {
    const { id } = await context.params;
    if (!id) return Response.json({ error: "Signal id is required" }, { status: 400 });
    const existing = await sql<{ id: string }>(`select id from signals where id = $1 limit 1`, [id]);
    if (!existing.length) return Response.json({ error: "Signal not found" }, { status: 404 });
    await sql(`delete from signal_events where signal_id = $1`, [id]);
    await sql(`delete from signal_history where id = $1`, [id]);
    await sql(`delete from signals where id = $1`, [id]);
    return Response.json({ ok: true, id });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete signal";
    return Response.json({ error: message }, { status: 500 });
  }
}
