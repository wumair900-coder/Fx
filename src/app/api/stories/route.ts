import { canPostMediaStories, requireUser } from "@/lib/access";
import { userFromRequest } from "@/lib/auth";
import { createStory, listActiveStories, saveStoryMedia } from "@/lib/stories";
import type { StoryKind } from "@/lib/community-types";

export async function GET(request: Request) {
  try {
    const user = await userFromRequest(request);
    const groups = await listActiveStories(user);
    return Response.json({ groups });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load stories";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const gate = await requireUser(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const kind = String(form.get("kind") || "image") as StoryKind;
      const caption = String(form.get("body") || "");
      const file = form.get("file");
      if (!(file instanceof File)) throw new Error("Choose an image or video file");
      if (kind !== "image" && kind !== "video") throw new Error("Media stories must be image or video");
      if (!canPostMediaStories(gate.user)) {
        return Response.json({ error: "Premium membership required to post image or video stories", requiredTier: "premium" }, { status: 403 });
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const media = await saveStoryMedia(gate.user.id, bytes, file.type || "application/octet-stream");
      if (media.kind !== kind) throw new Error(`Upload is a ${media.kind}, not a ${kind}`);
      const story = await createStory({ user: gate.user, kind, body: caption, mediaId: media.id });
      return Response.json({ ok: true, story });
    }
    const body = (await request.json()) as { kind?: StoryKind; body?: string };
    const kind = body.kind || "text";
    if (kind !== "text") throw new Error("Use multipart upload for image or video stories");
    const story = await createStory({ user: gate.user, kind: "text", body: body.body || "" });
    return Response.json({ ok: true, story });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not post story";
    return Response.json({ error: message }, { status: 400 });
  }
}
