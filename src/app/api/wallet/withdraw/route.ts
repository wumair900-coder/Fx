import { requireOwner } from "@/lib/auth";
import { executeWithdrawal, previewWithdrawal } from "@/lib/wallet";

export async function POST(request: Request) {
  const gate = await requireOwner(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as {
      amountUsdt?: number;
      network?: string;
      address?: string;
      confirm?: boolean;
    };
    if (!body.confirm) {
      const preview = await previewWithdrawal({
        amountUsdt: Number(body.amountUsdt),
        network: body.network || "",
        address: body.address || "",
      });
      return Response.json({ ok: true, preview, confirmationRequired: true });
    }
    const wallet = await executeWithdrawal({
      actorId: gate.user.id,
      amountUsdt: Number(body.amountUsdt),
      network: body.network || "",
      address: body.address || "",
      confirm: true,
    });
    return Response.json({ ok: true, wallet });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Withdrawal failed";
    const status = /too many withdrawal/i.test(message) ? 429 : 400;
    return Response.json({ error: message }, { status });
  }
}
