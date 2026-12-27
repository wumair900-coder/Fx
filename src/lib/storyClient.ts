const VISITOR_KEY = "umair_fx_story_visitor_v1";
const VIEWED_KEY = "umair_fx_story_viewed_v1";
const MAX_EDGE = 1080;
const MAX_DATA_URL_CHARS = 820_000;

export function getStoryVisitorId() {
  try {
    const existing = window.localStorage.getItem(VISITOR_KEY);
    if (existing && /^[A-Za-z0-9_-]{8,80}$/.test(existing)) return existing;
    const next = `v_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    window.localStorage.setItem(VISITOR_KEY, next);
    return next;
  } catch {
    return `v_${Date.now().toString(36)}fallback`;
  }
}

export function readLocalViewedStories() {
  try {
    const raw = window.localStorage.getItem(VIEWED_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : []);
  } catch {
    return new Set<string>();
  }
}

export function markLocalStoryViewed(storyId: string) {
  const viewed = readLocalViewedStories();
  viewed.add(storyId);
  try {
    window.localStorage.setItem(VIEWED_KEY, JSON.stringify([...viewed].slice(-400)));
  } catch {
    /* ignore quota */
  }
}

function loadImage(file: File) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read that image"));
    };
    image.src = url;
  });
}

export async function compressStoryImage(file: File) {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file");
  const image = await loadImage(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not prepare image preview");
  ctx.drawImage(image, 0, 0, width, height);

  const tryEncode = (type: string, quality: number) => canvas.toDataURL(type, quality);
  let dataUrl = tryEncode("image/webp", 0.82);
  if (!dataUrl.startsWith("data:image/webp")) dataUrl = tryEncode("image/jpeg", 0.82);
  let quality = 0.82;
  while (dataUrl.length > MAX_DATA_URL_CHARS && quality > 0.45) {
    quality -= 0.08;
    dataUrl = tryEncode(dataUrl.startsWith("data:image/webp") ? "image/webp" : "image/jpeg", quality);
  }
  if (dataUrl.length > MAX_DATA_URL_CHARS) {
    dataUrl = tryEncode("image/jpeg", 0.5);
  }
  if (dataUrl.length > MAX_DATA_URL_CHARS) throw new Error("Image is still too large after compression");
  return dataUrl;
}

export async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}
