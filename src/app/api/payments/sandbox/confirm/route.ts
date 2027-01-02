import { requireUser } from "@/lib/access";
import { confirmSandboxPayment } from "@/lib/payments";

export async function POST(request: Request) {
  const gate = await requireUser(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as { orderId?: string };
    if (!body.orderId) return Response.json({ error: "orderId is required" }, { status: 400 });
    const result = await confirmSandboxPayment(gate.user, body.orderId);
    return Response.json({ ok: true, charged: false, sandbox: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not confirm sandbox payment";
    return Response.json({ error: message }, { status: 400 });
  }
}
