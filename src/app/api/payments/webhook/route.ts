import { handlePaymentWebhook } from "@/lib/payments";

export async function POST(request: Request) {
  try {
    const raw = await request.text();
    const payload = JSON.parse(raw || "{}") as Record<string, unknown>;
    const signature = request.headers.get("x-nowpayments-sig") || request.headers.get("x-sandbox-sig");
    const result = await handlePaymentWebhook(payload, signature);
    if (!result.ok) return Response.json(result, { status: result.status ?? 400 });
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook failed";
    return Response.json({ ok: false, error: message }, { status: 400 });
  }
}
