import { requireAdmin } from "@/lib/access";
import { listChatReports, resolveChatReport } from "@/lib/chat";

export async function GET(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response) return gate.response;
  try {
    const reports = await listChatReports();
    return Response.json({ reports });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load reports";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as { reportId?: string; status?: "resolved" | "dismissed" };
    if (!body.reportId || (body.status !== "resolved" && body.status !== "dismissed")) {
      return Response.json({ error: "reportId and status are required" }, { status: 400 });
    }
    const report = await resolveChatReport(body.reportId, gate.user, body.status);
    return Response.json({ ok: true, report });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update report";
    return Response.json({ error: message }, { status: 400 });
  }
}
