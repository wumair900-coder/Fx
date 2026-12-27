import { requireAdmin } from "@/lib/access";
import { listStoriesForModeration, moderateStory } from "@/lib/stories";

export async function GET(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response) return gate.response;
  try {
    const stories = await listStoriesForModeration();
    return Response.json({ stories });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load stories";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as { storyId?: string; action?: "approve" | "remove" };
    if (!body.storyId || (body.action !== "approve" && body.action !== "remove")) {
      return Response.json({ error: "storyId and approve/remove action are required" }, { status: 400 });
    }
    const story = await moderateStory(body.storyId, gate.user, body.action);
    return Response.json({ ok: true, story });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not moderate story";
    return Response.json({ error: message }, { status: 400 });
  }
}
