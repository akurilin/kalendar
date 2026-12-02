import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Pure-Node crisp PNG icon generator (rounded emerald calendar badge with clean "K" / grid).
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // filter None
    rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw)),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function roundedRectSignedDist(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - (hw - r);
  const qy = Math.abs(y - cy) - (hh - r);
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return out + inside - r;
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const s = size;
  const pad = s * 0.08;
  const half = (s - pad * 2) / 2;
  const radius = s * 0.22;

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const d = roundedRectSignedDist(px, py, s / 2, s / 2, half, half, radius);
      const alpha = Math.max(0, Math.min(1, 0.5 - d));

      if (alpha <= 0) continue;

      const nx = (px - pad) / (s - pad * 2);
      const ny = (py - pad) / (s - pad * 2);

      // Base: clean white card with top emerald header bar + green selected slot grid
      let r = 255, g = 255, b = 255;

      if (ny < 0.30) {
        // Deep emerald header
        r = 16; g = 185; b = 129; // #10b981
        // subtle gradient darker at top
        const t = ny / 0.30;
        r = Math.round(5 + 11 * t);
        g = Math.round(150 + 35 * t);
        b = Math.round(105 + 24 * t);
      } else {
        // Light calendar body with 3x2 grid of slots (two highlighted green)
        const gx = (nx - 0.14) / 0.72;
        const gy = (ny - 0.40) / 0.46;
        if (gx >= 0 && gx <= 1 && gy >= 0 && gy <= 1) {
          const col = Math.floor(gx * 3);
          const row = Math.floor(gy * 2);
          const cellX = (gx * 3) % 1;
          const cellY = (gy * 2) % 1;
          if (cellX > 0.14 && cellX < 0.86 && cellY > 0.16 && cellY < 0.84) {
            const isSelected = (col === 0 && row === 0) || (col === 2 && row === 1);
            if (isSelected) {
              r = 16; g = 185; b = 129;
            } else {
              r = 226; g = 232; b = 240; // slate-200
            }
          }
        }
      }

      // Subtle border
      if (d > -Math.max(1, s * 0.045)) {
        r = Math.round(r * 0.88);
        g = Math.round(g * 0.90);
        b = Math.round(b * 0.92);
      }

      const idx = (y * s + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = Math.round(alpha * 255);
    }
  }
  return encodePng(size, buf);
}

export function generateIcons(outDir) {
  const iconsDir = path.join(outDir, 'icons');
  fs.mkdirSync(iconsDir, { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    fs.writeFileSync(path.join(iconsDir, `icon-${size}.png`), renderIcon(size));
  }
}

if (process.argv[1] && process.argv[1].endsWith('gen-icons.mjs')) {
  generateIcons(path.resolve('public'));
}
