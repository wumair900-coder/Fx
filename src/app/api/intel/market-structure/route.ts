import { loadMarketStructure } from "@/lib/intelLoaders";

export const maxDuration = 30;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const result = await loadMarketStructure(url.searchParams.get("symbol"), url.searchParams.get("tf"));
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Market structure unavailable";
    const status = message.includes("symbol must") ? 400 : 503;
    return Response.json(
      {
        error: message,
        structure: null,
        meta: { source: "fallback", live: false, stale: true, error: message, fetchedAt: new Date().toISOString() },
      },
      { status },
    );
  }
}
