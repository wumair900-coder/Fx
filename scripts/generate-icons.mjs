import { mkdir } from "node:fs/promises";
import sharp from "sharp";

const source = process.argv[2];
if (!source) {
  console.error("usage: node scripts/generate-icons.mjs <logo-image>");
  process.exit(1);
}

const background = { r: 3, g: 6, b: 12, alpha: 1 };

async function squarePng(size, outfile) {
  await sharp(source)
    .resize(size, size, { fit: "cover", position: "centre" })
    .png({ compressionLevel: 9 })
    .toFile(outfile);
}

async function maskablePng(size, outfile) {
  const inner = Math.round(size * 0.8);
  const pad = Math.round((size - inner) / 2);
  const emblem = await sharp(source)
    .resize(inner, inner, { fit: "cover", position: "centre" })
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
    .composite([{ input: emblem, left: pad, top: pad }])
    .png({ compressionLevel: 9 })
    .toFile(outfile);
}

await mkdir("public/icons", { recursive: true });
await squarePng(512, "public/logo.png");
await squarePng(192, "public/icons/icon-192.png");
await squarePng(512, "public/icons/icon-512.png");
await maskablePng(192, "public/icons/icon-maskable-192.png");
await maskablePng(512, "public/icons/icon-maskable-512.png");
await squarePng(192, "src/app/icon.png");
await squarePng(180, "src/app/apple-icon.png");
console.log("logo assets generated");
