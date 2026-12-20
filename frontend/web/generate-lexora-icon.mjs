import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(rootDir, "public");
const svgPath = path.join(publicDir, "lexora-icon.svg");

function buildIco(entries) {
  const headerSize = 6;
  const dirEntrySize = 16;
  const count = entries.length;
  let offset = headerSize + dirEntrySize * count;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Type: ICO
  header.writeUInt16LE(count, 4); // Image count

  const dirEntries = [];
  for (const entry of entries) {
    const dir = Buffer.alloc(dirEntrySize);
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, 0); // Width
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, 1); // Height
    dir.writeUInt8(0, 2); // Color palette
    dir.writeUInt8(0, 3); // Reserved
    dir.writeUInt16LE(1, 4); // Color planes
    dir.writeUInt16LE(32, 6); // Bits per pixel
    dir.writeUInt32LE(entry.png.length, 8); // Image data size
    dir.writeUInt32LE(offset, 12); // Offset to PNG data
    offset += entry.png.length;
    dirEntries.push(dir);
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.png)]);
}

async function renderPng(svgBuffer, size) {
  // Rasterize SVG at high DPI first so edges, curves, and strokes stay crisp at 16px and 32px.
  const density = Math.max(288, Math.ceil((size * 4 * 72) / 40));
  return sharp(svgBuffer, { density })
    .resize(size, size, {
      fit: "contain",
      kernel: sharp.kernel.lanczos3,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function main() {
  const svgBuffer = fs.readFileSync(svgPath);

  const icoSizes = [16, 32, 48];
  const icoEntries = [];
  for (const size of icoSizes) {
    const png = await renderPng(svgBuffer, size);
    icoEntries.push({ size, png });
  }

  const icoBuffer = buildIco(icoEntries);
  fs.writeFileSync(path.join(publicDir, "favicon.ico"), icoBuffer);

  const png16 = icoEntries.find((e) => e.size === 16).png;
  const png32 = icoEntries.find((e) => e.size === 32).png;
  const apple180 = await renderPng(svgBuffer, 180);

  fs.writeFileSync(path.join(publicDir, "icon-16.png"), png16);
  fs.writeFileSync(path.join(publicDir, "icon-32.png"), png32);
  fs.writeFileSync(path.join(publicDir, "apple-touch-icon.png"), apple180);

  console.log(
    JSON.stringify(
      {
        generated: [
          { file: "public/favicon.ico", bytes: icoBuffer.length, sizes: icoSizes },
          { file: "public/icon-16.png", bytes: png16.length },
          { file: "public/icon-32.png", bytes: png32.length },
          { file: "public/apple-touch-icon.png", bytes: apple180.length },
        ],
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
