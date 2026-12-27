import { userFromRequest } from "@/lib/auth";
import { recordStoryView } from "@/lib/stories";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const user = await userFromRequest(request);
    const body = (await request.json().catch(() => ({}))) as { visitorId?: string };
    const result = await recordStoryView(id, user, body.visitorId);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not record view";
    const status = message.includes("visitor id") ? 400 : 400;
    return Response.json({ error: message }, { status });
  }
}
