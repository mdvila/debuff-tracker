/**
 * Generates build/icon.ico for the packaged app.
 *
 *   node tools/make-icon.mjs
 *
 * Drawn procedurally (no image libraries): a dark rounded square with a
 * downward arrow — a debuff. Written as a multi-size ICO of PNG entries.
 */

import { deflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'build');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

const BG = [26, 29, 38];      // #1a1d26  panel
const EDGE = [51, 57, 73];    // #333949  border
const ARROW = [224, 101, 111]; // #e0656f  danger red

/* ------------------------------------------------------------ drawing */

/** Coverage of a pixel by a rounded rect, sampled 3x3 for cheap antialiasing. */
function roundRectCoverage(x, y, size, inset, radius) {
  const lo = inset;
  const hi = size - inset;
  let hits = 0;
  for (let sy = 0; sy < 3; sy++) {
    for (let sx = 0; sx < 3; sx++) {
      const px = x + (sx + 0.5) / 3;
      const py = y + (sy + 0.5) / 3;
      if (px < lo || px > hi || py < lo || py > hi) continue;
      // distance into the nearest corner circle
      const cx = Math.min(Math.max(px, lo + radius), hi - radius);
      const cy = Math.min(Math.max(py, lo + radius), hi - radius);
      const d = Math.hypot(px - cx, py - cy);
      if (d <= radius) hits++;
    }
  }
  return hits / 9;
}

/** Coverage by a downward arrow: a stem plus a triangular head. */
function arrowCoverage(x, y, size) {
  const s = size;
  let hits = 0;
  for (let sy = 0; sy < 3; sy++) {
    for (let sx = 0; sx < 3; sx++) {
      const px = (x + (sx + 0.5) / 3) / s;   // normalise to 0..1
      const py = (y + (sy + 0.5) / 3) / s;

      // stem: vertical bar from y .22 to .55
      const inStem = px >= 0.42 && px <= 0.58 && py >= 0.22 && py <= 0.56;

      // head: triangle spanning x .24...76 at y .52, converging to .5 at y .80
      let inHead = false;
      if (py >= 0.52 && py <= 0.80) {
        const t = (py - 0.52) / (0.80 - 0.52);
        const halfWidth = 0.26 * (1 - t);
        inHead = Math.abs(px - 0.5) <= halfWidth;
      }
      if (inStem || inHead) hits++;
    }
  }
  return hits / 9;
}

const mix = (a, b, t) => Math.round(a + (b - a) * t);

function renderRGBA(size) {
  const buf = Buffer.alloc(size * size * 4);
  const inset = Math.max(0.5, size * 0.03);
  const radius = size * 0.22;
  const edgeW = Math.max(1, size * 0.05);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const outer = roundRectCoverage(x, y, size, inset, radius);
      const inner = roundRectCoverage(x, y, size, inset + edgeW, Math.max(0, radius - edgeW));

      // border colour where outer covers but inner doesn't
      let r = mix(EDGE[0], BG[0], inner);
      let g = mix(EDGE[1], BG[1], inner);
      let b = mix(EDGE[2], BG[2], inner);

      const arrow = arrowCoverage(x, y, size);
      if (arrow > 0) {
        r = mix(r, ARROW[0], arrow);
        g = mix(g, ARROW[1], arrow);
        b = mix(b, ARROW[2], arrow);
      }

      const i = (y * size + x) * 4;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
      buf[i + 3] = Math.round(outer * 255);
    }
  }
  return buf;
}

/* --------------------------------------------------------------- PNG */

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePNG(rgba, size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;    // bit depth
  ihdr[9] = 6;    // colour type: RGBA
  // 10..12 = compression, filter, interlace — all 0

  // one filter byte (0 = none) per scanline
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* --------------------------------------------------------------- ICO */

function encodeICO(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);              // reserved
  header.writeUInt16LE(1, 2);              // 1 = icon
  header.writeUInt16LE(entries.length, 4);

  const dir = Buffer.alloc(16 * entries.length);
  let offset = header.length + dir.length;

  entries.forEach((e, i) => {
    const o = i * 16;
    dir[o] = e.size >= 256 ? 0 : e.size;     // 0 means 256
    dir[o + 1] = e.size >= 256 ? 0 : e.size;
    dir[o + 2] = 0;                          // palette count
    dir[o + 3] = 0;                          // reserved
    dir.writeUInt16LE(1, o + 4);             // colour planes
    dir.writeUInt16LE(32, o + 6);            // bits per pixel
    dir.writeUInt32LE(e.png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += e.png.length;
  });

  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

/* -------------------------------------------------------------- main */

const entries = SIZES.map((size) => ({ size, png: encodePNG(renderRGBA(size), size) }));

await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, 'icon.ico'), encodeICO(entries));
await writeFile(join(OUT, 'icon.png'), entries.at(-1).png);   // 256px, for reference

console.log(`build/icon.ico  ${SIZES.join(', ')}px`);