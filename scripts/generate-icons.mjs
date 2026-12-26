import { mkdir } from "node:fs/promises";
import sharp from "sharp";

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="96" fill="#0b0e11"/>
  <rect x="56" y="56" width="400" height="400" rx="72" fill="#12161c" stroke="#f0b90b" stroke-width="16"/>
  <path d="M128 332 L196 248 L252 292 L332 176 L384 220" fill="none" stroke="#0ecb81" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="384" cy="220" r="18" fill="#f0b90b"/>
  <text x="256" y="400" text-anchor="middle" font-family="Arial, sans-serif" font-size="68" font-weight="700" fill="#eaecef">UFX</text>
</svg>
`;

await mkdir("public/icons", { recursive: true });
const source = Buffer.from(svg);
for (const size of [192, 512]) {
  await sharp(source).resize(size, size).png().toFile(`public/icons/icon-${size}.png`);
  await sharp(source).resize(size, size).png().toFile(`public/icons/icon-${size}-maskable.png`);
}
console.log("icons generated");
