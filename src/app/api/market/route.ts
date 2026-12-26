import { getMarketSnapshot } from "@/lib/market";

export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const scope = url.searchParams.get("scope") === "all" ? "all" : "usdt";
    const snapshot = await getMarketSnapshot(scope);
    return Response.json({
      overview: snapshot.overview,
      meta: snapshot.meta,
      listings: snapshot.listings,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load MEXC market data";
    return Response.json(
      {
        error: message,
        meta: {
          source: "fallback",
          fetchedAt: new Date().toISOString(),
          stale: true,
          error: message,
          live: false,
        },
      },
      { status: 503 },
    );
  }
}
