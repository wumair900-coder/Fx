import { loadScanner } from "@/lib/intelligence";

export const maxDuration = 60;

export async function GET() {
  try {
    const result = await loadScanner();
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Scanner unavailable";
    return Response.json(
      {
        error: message,
        scanner: null,
        meta: { source: "fallback", live: false, stale: true, error: message, fetchedAt: new Date().toISOString() },
      },
      { status: 503 },
    );
  }
}
