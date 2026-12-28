import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

// Writes the PNG icons that the manifest needs, without any dependency.
// The pages use public/icons/logo.svg: keep the shape and the colors the same in both.
const TOP = [31, 202, 185];
const BOTTOM = [10, 99, 230];

// The sound bars, in whole pixels so that they stay sharp in every size.
// 128 has a clear border because the extension store asks for one.
const ICONS = [
  { size: 16, border: 0, barWidth: 2, barRadius: 0.5, barHeights: [10, 6, 2], step: 3, left: 4 },
  { size: 32, border: 0, barWidth: 4, barRadius: 2, barHeights: [20, 14, 8, 4], step: 6, left: 6 },
  { size: 48, border: 0, barWidth: 6, barRadius: 3, barHeights: [28, 20, 14, 6], step: 8, left: 10 },
  { size: 128, border: 16, barWidth: 12, barRadius: 6, barHeights: [54, 40, 26, 12], step: 15, left: 37 },
];
const SAMPLES = 8;

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function isInTile(x, y, size, border) {
  const side = size - 2 * border;
  const corner = side * 0.344;
  const fromEdge = (v) => Math.min(v - border, border + side - v);
  const dx = Math.max(0, corner - fromEdge(x)) / corner;
  const dy = Math.max(0, corner - fromEdge(y)) / corner;
  return dx ** 3.26 + dy ** 3.26 <= 1;
}

function isInBar(x, y, icon) {
  const { barWidth, barRadius } = icon;
  return icon.barHeights.some((height, i) => {
    const middle = icon.left + i * icon.step + barWidth / 2;
    const dx = Math.max(0, Math.abs(x - middle) - (barWidth / 2 - barRadius));
    const dy = Math.max(0, Math.abs(y - icon.size / 2) - (height / 2 - barRadius));
    return Math.hypot(dx, dy) <= barRadius;
  });
}

// Share of the pixel (0 to 1) for which the test is true. This gives smooth edges.
function getCoverage(px, py, test) {
  let hits = 0;
  for (let i = 0; i < SAMPLES; i++) {
    for (let j = 0; j < SAMPLES; j++) {
      if (test(px + (i + 0.5) / SAMPLES, py + (j + 0.5) / SAMPLES)) hits++;
    }
  }
  return hits / SAMPLES ** 2;
}

function makeIconPng(icon) {
  const { size, border } = icon;
  const raw = Buffer.alloc((size * 4 + 1) * size); // each row starts with filter type 0 (None)

  for (let y = 0; y < size; y++) {
    const t = Math.min(1, Math.max(0, (y + 0.5 - border) / (size - 2 * border)));
    for (let x = 0; x < size; x++) {
      const px = y * (size * 4 + 1) + 1 + x * 4;
      const white = getCoverage(x, y, (sx, sy) => isInBar(sx, sy, icon));
      for (let c = 0; c < 3; c++) {
        const background = TOP[c] * (1 - t) + BOTTOM[c] * t;
        raw[px + c] = Math.round(background * (1 - white) + 255 * white);
      }
      raw[px + 3] = Math.round(255 * getCoverage(x, y, (sx, sy) => isInTile(sx, sy, size, border)));
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function main() {
  const iconsDir = path.resolve(process.cwd(), 'public/icons');
  await fs.mkdir(iconsDir, { recursive: true });
  for (const icon of ICONS) {
    await fs.writeFile(path.join(iconsDir, `icon-${icon.size}.png`), makeIconPng(icon));
  }
  console.log(`Generated AvaDub PNG icons (${ICONS.map((icon) => icon.size).join(', ')}).`);
}

main();
