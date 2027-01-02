import { requireOwner } from "@/lib/auth";
import { paymentPublicStatus } from "@/lib/payments";
import { listWalletHistory } from "@/lib/wallet";

export async function GET(request: Request) {
  const gate = await requireOwner(request);
  if (gate.response) return gate.response;
  try {
    const wallet = await listWalletHistory();
    return Response.json({ wallet, payment: paymentPublicStatus() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load wallet";
    return Response.json({ error: message }, { status: 500 });
  }
}
