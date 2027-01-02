import { mkdir } from "node:fs/promises";
import sharp from "sharp";

const source = process.argv[2] || "public/brand/umair-fx-poster.webp";
const background = { r: 11, g: 14, b: 17, alpha: 1 };

async function containSquare(size, outfile, inset = 0) {
  const inner = Math.max(1, size - inset * 2);
  const poster = await sharp(source)
    .resize(inner, inner, { fit: "contain", background })
    .png()
    .toBuffer();
  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background,
    },
  })
    .composite([{ input: poster, gravity: "centre" }])
    .png({ compressionLevel: 9 })
    .toFile(outfile);
}

await mkdir("public/icons", { recursive: true });
await containSquare(512, "public/logo.png");
await containSquare(192, "public/icons/icon-192.png");
await containSquare(512, "public/icons/icon-512.png");
await containSquare(192, "public/icons/icon-maskable-192.png", Math.round(192 * 0.1));
await containSquare(512, "public/icons/icon-maskable-512.png", Math.round(512 * 0.1));
await containSquare(192, "src/app/icon.png");
await containSquare(180, "src/app/apple-icon.png");
await containSquare(180, "public/apple-icon.png");
await containSquare(32, "src/app/favicon-32.png");
console.log("logo assets generated from the full poster");
