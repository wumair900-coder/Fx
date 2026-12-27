import { loadVolumeDelta } from "@/lib/intelLoaders";

export const maxDuration = 30;

export async function GET(request: Request) {
  try {
    const symbol = new URL(request.url).searchParams.get("symbol");
    const result = await loadVolumeDelta(symbol);
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Volume delta unavailable";
    const status = message.includes("symbol must") ? 400 : 503;
    return Response.json(
      {
        error: message,
        volumeDelta: null,
        meta: { source: "fallback", live: false, stale: true, error: message, fetchedAt: new Date().toISOString() },
      },
      { status },
    );
  }
}
