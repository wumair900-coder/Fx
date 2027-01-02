import { requireUser } from "@/lib/access";
import { startCheckout } from "@/lib/subscriptions";

export async function POST(request: Request) {
  const gate = await requireUser(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as { tier?: string };
    const result = await startCheckout(gate.user, body.tier || "");
    if (!result.ok) return Response.json(result, { status: 402 });
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not start checkout";
    return Response.json({ error: message, charged: false }, { status: 400 });
  }
}
