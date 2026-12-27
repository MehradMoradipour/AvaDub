import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

// Minimal zero-dependency PNG generator for clean AvaDub extension icons.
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

function makeIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.44;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter type None
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist <= radius) {
        // Emerald-to-sky gradient circle with soundwave bars in the center
        const t = (x + y) / (2 * size);
        let r = Math.round(16 * (1 - t) + 14 * t);
        let g = Math.round(185 * (1 - t) + 165 * t);
        let b = Math.round(129 * (1 - t) + 233 * t);

        const nx = dx / radius;
        const ny = Math.abs(dy) / radius;
        const inBar1 = Math.abs(nx + 0.36) < 0.09 && ny < 0.28;
        const inBar2 = Math.abs(nx) < 0.1 && ny < 0.52;
        const inBar3 = Math.abs(nx - 0.36) < 0.09 && ny < 0.34;
        if (inBar1 || inBar2 || inBar3) {
          r = 2;
          g = 44;
          b = 34;
        }

        raw[px] = r;
        raw[px + 1] = g;
        raw[px + 2] = b;
        raw[px + 3] = 255;
      } else {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
      }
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
  for (const size of [16, 48, 128]) {
    await fs.writeFile(path.join(iconsDir, `icon-${size}.png`), makeIconPng(size));
  }
  console.log('Generated AvaDub PNG icons (16, 48, 128).');
}

main();
