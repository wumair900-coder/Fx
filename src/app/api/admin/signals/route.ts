import { requireAdmin } from "@/lib/access";
import { cancelSignal, listAdminSignals } from "@/lib/admin";

export async function GET(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response) return gate.response;
  try {
    const signals = await listAdminSignals();
    return Response.json({ signals });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load signals";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as { signalId?: string; action?: string };
    if (!body.signalId) return Response.json({ error: "signalId is required" }, { status: 400 });
    if (body.action !== "cancel") return Response.json({ error: "Only cancel is supported" }, { status: 400 });
    const signal = await cancelSignal(body.signalId, gate.user);
    return Response.json({ ok: true, signal });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update signal";
    return Response.json({ error: message }, { status: 400 });
  }
}
