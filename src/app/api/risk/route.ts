import { requireOwner } from "@/lib/auth";
import { getGuardrailStatus, updateRiskGuardrails } from "@/lib/guardrails";
import {
  leverageSnapshot,
  positionSize,
  riskPercentage,
  riskToReward,
  stopLossFromRisk,
  takeProfitFromRr,
} from "@/lib/risk";
import type { Direction } from "@/lib/types";

export async function GET() {
  try {
    const status = await getGuardrailStatus();
    return Response.json({ guardrails: status });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load risk guardrails";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const gate = await requireOwner(request);
  if (gate.response) return gate.response;
  try {
    const body = (await request.json()) as { maxDailyLossPct?: number; maxOpenTrades?: number };
    await updateRiskGuardrails(body);
    const status = await getGuardrailStatus();
    return Response.json({ ok: true, guardrails: status });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save risk guardrails";
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      kind?: string;
      equity?: number;
      riskAmount?: number;
      riskPct?: number;
      entry?: number;
      sl?: number;
      tp?: number;
      rr?: number;
      qty?: number;
      leverage?: number;
      direction?: Direction;
      target?: number;
    };
    const kind = body.kind || "position";
    if (kind === "risk-percent") {
      return Response.json({ result: { riskPct: riskPercentage(Number(body.equity), Number(body.riskAmount)) } });
    }
    if (kind === "position") {
      return Response.json({
        result: positionSize({
          equity: Number(body.equity),
          riskPct: Number(body.riskPct),
          entry: Number(body.entry),
          sl: Number(body.sl),
          leverage: Number(body.leverage),
          direction: body.direction,
        }),
      });
    }
    if (kind === "stop-loss") {
      return Response.json({
        result: stopLossFromRisk({
          entry: Number(body.entry),
          direction: body.direction === "SHORT" ? "SHORT" : "LONG",
          riskAmount: Number(body.riskAmount),
          qty: Number(body.qty),
        }),
      });
    }
    if (kind === "take-profit") {
      return Response.json({
        result: takeProfitFromRr({
          entry: Number(body.entry),
          sl: Number(body.sl),
          rr: Number(body.rr),
          direction: body.direction,
        }),
      });
    }
    if (kind === "rr") {
      return Response.json({
        result: riskToReward({
          entry: Number(body.entry),
          sl: Number(body.sl),
          tp: Number(body.tp),
          direction: body.direction,
        }),
      });
    }
    if (kind === "leverage") {
      return Response.json({
        result: leverageSnapshot({
          direction: body.direction === "SHORT" ? "SHORT" : "LONG",
          entry: Number(body.entry),
          leverage: Number(body.leverage),
          qty: body.qty,
          target: body.target,
        }),
      });
    }
    return Response.json({ error: "Unknown calculator" }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Calculator failed";
    return Response.json({ error: message }, { status: 400 });
  }
}
