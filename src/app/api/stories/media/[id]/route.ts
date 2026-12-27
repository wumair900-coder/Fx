import { readStoryMedia } from "@/lib/stories";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const media = await readStoryMedia(id);
    if (!media) return Response.json({ error: "Media not found" }, { status: 404 });
    return new Response(media.bytes, {
      headers: {
        "Content-Type": media.mimeType,
        "Cache-Control": "private, max-age=60",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load media";
    return Response.json({ error: message }, { status: 500 });
  }
}
