import { canPostMediaStories, requireUser } from "@/lib/access";
import { userFromRequest } from "@/lib/auth";
import { createStory, listActiveStories, saveStoryMedia } from "@/lib/stories";
import type { StoryKind } from "@/lib/community-types";
import { isStoryKind } from "@/lib/story-validate";

export async function GET(request: Request) {
  try {
    const user = await userFromRequest(request);
    const visitorId = new URL(request.url).searchParams.get("visitorId");
    const groups = await listActiveStories(user, visitorId);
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
      const caption = String(form.get("body") || form.get("caption") || "");
      const file = form.get("file");
      if (!(file instanceof File)) throw new Error("Choose an image or video file");
      if (kind !== "image" && kind !== "video" && kind !== "signal") {
        throw new Error("Media stories must be image, video, or signal");
      }
      if (kind === "video" && !canPostMediaStories(gate.user)) {
        return Response.json({ error: "Premium membership required to post video stories", requiredTier: "premium" }, { status: 403 });
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const media = await saveStoryMedia(gate.user.id, bytes, file.type || "application/octet-stream");
      if (kind === "video" && media.kind !== "video") throw new Error(`Upload is a ${media.kind}, not a video`);
      if ((kind === "image" || kind === "signal") && media.kind !== "image") {
        throw new Error(`Upload is a ${media.kind}, not an image`);
      }
      const story = await createStory({
        user: gate.user,
        kind: kind === "signal" ? "signal" : media.kind,
        body: caption,
        caption,
        mediaId: media.id,
      });
      return Response.json({ ok: true, story });
    }
    const body = (await request.json()) as {
      kind?: StoryKind;
      body?: string;
      caption?: string;
      bgGradient?: string;
      imageData?: string;
      signalSnapshot?: unknown;
    };
    const kind = body.kind || "text";
    if (!isStoryKind(kind)) throw new Error("Unknown story type");
    if (kind === "video") throw new Error("Use multipart upload for video stories");
    const story = await createStory({
      user: gate.user,
      kind,
      body: body.body || body.caption || "",
      caption: body.caption || (kind === "text" ? null : body.body) || "",
      bgGradient: body.bgGradient,
      imageData: body.imageData,
      signalSnapshot: body.signalSnapshot,
    });
    return Response.json({ ok: true, story });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not post story";
    return Response.json({ error: message }, { status: 400 });
  }
}
