import { loadWhales } from "@/lib/intelligence";

export const maxDuration = 60;

export async function GET() {
  try {
    const result = await loadWhales();
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Whale tracker unavailable";
    return Response.json(
      {
        error: message,
        whales: null,
        meta: { source: "fallback", live: false, stale: true, error: message, fetchedAt: new Date().toISOString() },
      },
      { status: 503 },
    );
  }
}
