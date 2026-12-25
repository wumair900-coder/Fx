import { listHistory } from "@/lib/store";

export async function GET() {
  try {
    const history = await listHistory();
    return Response.json(history);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load signal history";
    return Response.json({ error: message, signals: [], summary: null }, { status: 503 });
  }
}
