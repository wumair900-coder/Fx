import { requireUser } from "@/lib/access";
import { reportChat } from "@/lib/chat";

export async function POST(request: Request) {
  const gate = await requireUser(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as { messageId?: string; reportedUserId?: string; reason?: string };
    const report = await reportChat({
      reporter: gate.user,
      messageId: body.messageId,
      reportedUserId: body.reportedUserId,
      reason: body.reason || "",
    });
    return Response.json({ ok: true, report });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not submit report";
    return Response.json({ error: message }, { status: 400 });
  }
}
