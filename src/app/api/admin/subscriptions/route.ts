import { requireAdmin } from "@/lib/access";
import { assignSubscription, paymentScaffoldStatus } from "@/lib/subscriptions";
import { listAdminUsers } from "@/lib/admin";

export async function GET(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response) return gate.response;
  try {
    const users = await listAdminUsers();
    return Response.json({ users, payment: paymentScaffoldStatus() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load subscriptions";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as { userId?: string; tier?: string; days?: number };
    if (!body.userId || !body.tier) return Response.json({ error: "userId and tier are required" }, { status: 400 });
    const subscription = await assignSubscription({
      userId: body.userId,
      tier: body.tier,
      days: body.days,
      actorId: gate.user.id,
    });
    return Response.json({ ok: true, subscription });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not assign subscription";
    return Response.json({ error: message }, { status: 400 });
  }
}
