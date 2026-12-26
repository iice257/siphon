// Pure Node script that generates build/icon.ico (multi-resolution PNG-in-ICO: 16, 24, 32, 48, 64, 128, 256),
// build/icon.png (256x256), and build/tray.png (32x32) matching Siphon's machined dual-chevron emblem.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
const buildDir = path.join(root, 'build');
const publicDir = path.join(root, 'public');
fs.mkdirSync(buildDir, { recursive: true });
fs.mkdirSync(publicDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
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

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOffset = y * (width * 4 + 1);
    raw[rowOffset] = 0;
    rgba.copy(raw, rowOffset + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function blend(dst, r, g, b, a) {
  const alpha = Math.max(0, Math.min(1, a));
  const inv = 1 - alpha;
  return [
    dst[0] * inv + r * alpha,
    dst[1] * inv + g * alpha,
    dst[2] * inv + b * alpha,
    dst[3] + (1 - dst[3]) * alpha,
  ];
}

function renderSiphonIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 1.4 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;
      let col = [0, 0, 0, 0];

      // Machined Obsidian Squircle
      const boxD = sdRoundedBox(nx, ny, 0.90, 0.90, 0.44);
      const boxAlpha = Math.max(0, Math.min(1, 0.5 - boxD / (aa * 1.5)));
      if (boxAlpha > 0) {
        const vt = Math.max(0, Math.min(1, (ny + 0.9) / 1.8));
        const bgR = 27 * (1 - vt) + 9 * vt;
        const bgG = 32 * (1 - vt) + 11 * vt;
        const bgB = 42 * (1 - vt) + 14 * vt;
        col = blend(col, bgR, bgG, bgB, boxAlpha);

        // Subtle inner ambient radial top glow (very restrained)
        const rad = Math.hypot(nx, ny + 0.65);
        const sheen = Math.max(0, 1 - rad / 1.35) * 0.09;
        col = blend(col, 130, 180, 255, sheen * boxAlpha);

        // Crisp continuous rim highlight (smoothly fades from top to bottom)
        const rimD = Math.abs(boxD + 0.024);
        const rimBase = Math.max(0, Math.min(1, (0.017 - rimD) / (aa * 1.4)));
        const rimIntensity = 0.22 * (1 - vt) + 0.07 * vt;
        col = blend(col, 255, 255, 255, rimBase * rimIntensity * boxAlpha);

        // Upper silver-white chevron: (-0.42, -0.33) -> (0, 0.04) -> (0.42, -0.33)
        const stroke = 0.082;
        const dTopL = distToSegment(nx, ny, -0.42, -0.33, 0, 0.04);
        const dTopR = distToSegment(nx, ny, 0, 0.04, 0.42, -0.33);
        const dTop = Math.min(dTopL, dTopR) - stroke;
        const topA = Math.max(0, Math.min(1, 0.5 - dTop / (aa * 1.7)));
        if (topA > 0) {
          col = blend(col, 244, 246, 250, topA * 0.94);
        }

        // Lower Signal Cobalt chevron: (-0.42, 0.05) -> (0, 0.42) -> (0.42, 0.05)
        const dBotL = distToSegment(nx, ny, -0.42, 0.05, 0, 0.42);
        const dBotR = distToSegment(nx, ny, 0, 0.42, 0.42, 0.05);
        const dBot = Math.min(dBotL, dBotR) - stroke;
        const botA = Math.max(0, Math.min(1, 0.5 - dBot / (aa * 1.7)));
        if (botA > 0) {
          const bt = Math.max(0, Math.min(1, (ny - 0.0) / 0.48));
          const r = 136 * (1 - bt) + 46 * bt;
          const g = 190 * (1 - bt) + 114 * bt;
          const b = 255 * (1 - bt) + 240 * bt;
          col = blend(col, r, g, b, botA);
        }

        // Precision base catch bar: (-0.25, 0.60) -> (0.25, 0.60)
        const dBar = distToSegment(nx, ny, -0.25, 0.60, 0.25, 0.60) - 0.046;
        const barA = Math.max(0, Math.min(1, 0.5 - dBar / (aa * 1.7)));
        if (barA > 0) {
          col = blend(col, 88, 152, 255, barA * 0.72);
        }
      }

      const idx = (y * size + x) * 4;
      rgba[idx] = Math.round(Math.max(0, Math.min(255, col[0])));
      rgba[idx + 1] = Math.round(Math.max(0, Math.min(255, col[1])));
      rgba[idx + 2] = Math.round(Math.max(0, Math.min(255, col[2])));
      rgba[idx + 3] = Math.round(Math.max(0, Math.min(255, col[3] * 255)));
    }
  }
  return encodePng(size, size, rgba);
}

function buildIco(sizes) {
  const pngs = sizes.map((s) => ({ size: s, buf: renderSiphonIcon(s) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);

  const entries = [];
  let offset = 6 + pngs.length * 16;
  for (const item of pngs) {
    const entry = Buffer.alloc(16);
    entry[0] = item.size >= 256 ? 0 : item.size;
    entry[1] = item.size >= 256 ? 0 : item.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(item.buf.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += item.buf.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.buf)]);
}

fs.writeFileSync(path.join(buildDir, 'icon.ico'), buildIco([16, 24, 32, 48, 64, 128, 256]));
fs.writeFileSync(path.join(buildDir, 'icon.png'), renderSiphonIcon(256));
fs.writeFileSync(path.join(buildDir, 'tray.png'), renderSiphonIcon(32));
fs.writeFileSync(path.join(publicDir, 'tray.png'), renderSiphonIcon(32));
console.log('[generate-icons] Regenerated refined Siphon icon set');
