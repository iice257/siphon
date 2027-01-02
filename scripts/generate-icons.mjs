// Pure Node script that generates build/icon.ico (multi-resolution PNG-in-ICO: 16, 24, 32, 48, 64, 128, 256),
// build/icon.png (512x512 for macOS/Linux/Electron notifications), and build/tray.png + public/tray.png (32x32)
// matching Siphon's Paint "Into the paint" emblem (cobalt tile, pink/yellow chevrons, white/mint waves).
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
  return Math.hypot(px - (x1 + t * dx), py - (py1(y1, dy, t)));
}

function py1(y1, dy, t) {
  return y1 + t * dy;
}

function sdRoundedRect(px, py, x0, y0, w, h, r) {
  const cx = x0 + w / 2;
  const cy = y0 + h / 2;
  const qx = Math.abs(px - cx) - w / 2 + r;
  const qy = Math.abs(py - cy) - h / 2 + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

// Evaluate y(x) on a piecewise cubic Bezier curve defined in SVG 256x256 space
function sampleCubic(x0, y0, x1, y1, x2, y2, x3, y3, targetX) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 18; i++) {
    const t = (lo + hi) * 0.5;
    const mt = 1 - t;
    const x = mt * mt * mt * x0 + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3;
    if (x < targetX) lo = t;
    else hi = t;
  }
  const t = (lo + hi) * 0.5;
  const mt = 1 - t;
  return mt * mt * mt * y0 + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3;
}

// White wave: M0 204 C40 188 74 192 128 200 S218 212 256 194
// Reflected first control point of S segment: (2*128 - 74, 2*200 - 192) = (182, 208)
function whiteWaveY(x) {
  if (x <= 128) return sampleCubic(0, 204, 40, 188, 74, 192, 128, 200, x);
  return sampleCubic(128, 200, 182, 208, 218, 212, 256, 194, x);
}

// Mint wave: M0 236 C44 218 88 236 132 230 S214 222 256 232
// Reflected first control point of S segment: (2*132 - 88, 2*230 - 236) = (176, 224)
function mintWaveY(x) {
  if (x <= 132) return sampleCubic(0, 236, 44, 218, 88, 236, 132, 230, x);
  return sampleCubic(132, 230, 176, 224, 214, 222, 256, 232, x);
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
  const scale = 256 / size;
  const aa = scale * 0.9;

  // Precompute wave heights per column for speed
  const whiteY = new Float64Array(size);
  const mintY = new Float64Array(size);
  for (let x = 0; x < size; x++) {
    const sx = (x + 0.5) * scale;
    whiteY[x] = whiteWaveY(sx);
    mintY[x] = mintWaveY(sx);
  }

  for (let y = 0; y < size; y++) {
    const sy = (y + 0.5) * scale;
    for (let x = 0; x < size; x++) {
      const sx = (x + 0.5) * scale;
      let col = [0, 0, 0, 0];

      // Clipped squircle tile: 256x256 with rx=62 (leave slight 4px padding at tiny sizes? No, match SVG 0..256 directly)
      const tileD = sdRoundedRect(sx, sy, 0, 0, 256, 256, 62);
      const tileAlpha = Math.max(0, Math.min(1, 0.5 - tileD / (aa * 1.4)));

      if (tileAlpha > 0) {
        // Cobalt base (#1D28E0 = 29, 40, 224)
        col = [29, 40, 224, 1];

        // Upper chevron: M68 48 L128 96 L188 48, strokeWidth=28, Pink #FF7AB8 (255, 122, 184)
        const dTop =
          Math.min(
            distToSegment(sx, sy, 68, 48, 128, 96),
            distToSegment(sx, sy, 128, 96, 188, 48)
          ) - 14;
        const topA = Math.max(0, Math.min(1, 0.5 - dTop / (aa * 1.3)));
        if (topA > 0) col = blend(col, 255, 122, 184, topA);

        // Lower chevron: M68 104 L128 152 L188 104, strokeWidth=28, Yellow #FFD93B (255, 217, 59)
        const dBot =
          Math.min(
            distToSegment(sx, sy, 68, 104, 128, 152),
            distToSegment(sx, sy, 128, 152, 188, 104)
          ) - 14;
        const botA = Math.max(0, Math.min(1, 0.5 - dBot / (aa * 1.3)));
        if (botA > 0) col = blend(col, 255, 217, 59, botA);

        // White top paint wave (#FFFFFF = 255, 255, 255)
        const wD = whiteY[x] - sy;
        const wA = Math.max(0, Math.min(1, 0.5 - wD / (aa * 1.3)));
        if (wA > 0) col = blend(col, 255, 255, 255, wA);

        // Mint bottom paint wave (#35D39A = 53, 211, 154)
        const mD = mintY[x] - sy;
        const mA = Math.max(0, Math.min(1, 0.5 - mD / (aa * 1.3)));
        if (mA > 0) col = blend(col, 53, 211, 154, mA);

        col[3] = tileAlpha;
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
fs.writeFileSync(path.join(buildDir, 'icon.png'), renderSiphonIcon(512));
fs.writeFileSync(path.join(buildDir, 'tray.png'), renderSiphonIcon(32));
fs.writeFileSync(path.join(publicDir, 'tray.png'), renderSiphonIcon(32));
console.log('[generate-icons] Regenerated Paint Siphon icon set (Swapped Logo 3)');
