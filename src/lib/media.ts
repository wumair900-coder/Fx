import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from "./community-types";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const VIDEO_TYPES = new Set(["video/mp4", "video/webm"]);

function startsWith(bytes: Uint8Array, signature: number[]) {
  return signature.every((value, index) => bytes[index] === value);
}

export function detectMediaKind(bytes: Uint8Array, declaredType: string) {
  const mime = declaredType.trim().toLowerCase();
  if (bytes.length >= 3 && startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return { kind: "image" as const, mimeType: "image/jpeg" };
  }
  if (bytes.length >= 8 && startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { kind: "image" as const, mimeType: "image/png" };
  }
  if (bytes.length >= 6 && startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) {
    return { kind: "image" as const, mimeType: "image/gif" };
  }
  if (
    bytes.length >= 12 &&
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { kind: "image" as const, mimeType: "image/webp" };
  }
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    return { kind: "video" as const, mimeType: "video/mp4" };
  }
  if (bytes.length >= 4 && startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    return { kind: "video" as const, mimeType: "video/webm" };
  }
  if (IMAGE_TYPES.has(mime) || VIDEO_TYPES.has(mime)) {
    throw new Error("File contents do not match a supported image or video type");
  }
  throw new Error("Only JPEG, PNG, WEBP, GIF, MP4, and WEBM uploads are allowed");
}

export function assertMediaSize(kind: "image" | "video", size: number) {
  if (kind === "image" && size > MAX_IMAGE_BYTES) {
    throw new Error("Image stories must be 2 MB or smaller");
  }
  if (kind === "video" && size > MAX_VIDEO_BYTES) {
    throw new Error("Video stories must be 8 MB or smaller");
  }
  if (size <= 0) throw new Error("Upload is empty");
}

export function sanitizeText(value: string, max: number, label: string) {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) throw new Error(`${label} is required`);
  if (text.length > max) throw new Error(`${label} must be ${max} characters or fewer`);
  return text;
}
