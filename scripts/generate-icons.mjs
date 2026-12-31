// Generates the PWA PNG icons (192 / 512 / maskable) at build time so the repo
// stays text-only. Pure Node: hand-rolled PNG encoder + a tiny rasteriser that
// draws an amber table-tennis paddle + ball on matte black.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const BLACK = [10, 10, 11, 255];
const AMBER = [245, 158, 11, 255];
const WHITE = [250, 250, 250, 255];
const SLATE = [38, 38, 43, 255];

function render(size, { maskable = false } = {}) {
  const px = Buffer.alloc(size * size * 4);
  const pad = maskable ? 0.14 : 0.04; // keep art inside the maskable safe zone
  const scale = 1 - pad * 2;
  const at = (v) => (pad + v * scale) * size;
  const dist = (x, y, cx, cy) => Math.hypot(x - cx, y - cy);

  // Paddle head centre/radius, handle as a rotated rounded rect, ball top-right.
  const head = { x: at(0.42), y: at(0.40), r: 0.27 * scale * size };
  const ball = { x: at(0.76), y: at(0.24), r: 0.095 * scale * size };
  const angle = Math.PI / 4.6;
  const handle = { x: at(0.60), y: at(0.62), len: 0.34 * scale * size, w: 0.055 * scale * size };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let color = BLACK;
      // subtle ring behind the paddle
      if (Math.abs(dist(x, y, head.x, head.y) - head.r * 1.22) < size * 0.008) color = SLATE;
      // handle (rotate point into handle space)
      const dx = x - handle.x;
      const dy = y - handle.y;
      const along = dx * Math.cos(angle) + dy * Math.sin(angle);
      const across = -dx * Math.sin(angle) + dy * Math.cos(angle);
      if (along > -handle.len / 2 && along < handle.len / 2 && Math.abs(across) < handle.w) color = WHITE;
      // paddle head
      if (dist(x, y, head.x, head.y) <= head.r) color = AMBER;
      if (dist(x, y, head.x, head.y) <= head.r * 0.82) color = [217, 119, 6, 255];
      // ball
      if (dist(x, y, ball.x, ball.y) <= ball.r) color = WHITE;
      const i = (y * size + x) * 4;
      px[i] = color[0]; px[i + 1] = color[1]; px[i + 2] = color[2]; px[i + 3] = color[3];
    }
  }
  return encodePng(size, px);
}

writeFileSync(join(outDir, 'icon-192.png'), render(192));
writeFileSync(join(outDir, 'icon-512.png'), render(512));
writeFileSync(join(outDir, 'icon-maskable-512.png'), render(512, { maskable: true }));
console.log('PWA icons generated in public/icons/');
