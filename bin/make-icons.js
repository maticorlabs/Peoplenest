// Draws the PNG icons of the installable app from the same shapes as public/icons/icon.svg.
// Only needed after a change of the mark: node bin/make-icons.js
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { root } from './config.js';

const BACK = [0x2c, 0x1a, 0x31];
const arc = (cx, cy, r, from, to) => Array.from({ length: 9 }, (_, i) => {
  const angle = ((from + ((to - from) * i) / 8) * Math.PI) / 180;
  return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
});
const SHAPES = [
  { colour: [0xea, 0xdf, 0xee], width: 2.6, points: [[27, 17], ...arc(24, 8, 3, 0, -90), ...arc(8, 8, 3, -90, -180), ...arc(8, 24, 3, 180, 90), [17, 27]] },
  { colour: [0xe2, 0xa8, 0xd9], width: 2.6, points: [[21.5, 16.5], ...arc(20, 13, 1.5, 0, -90), ...arc(13, 13, 1.5, -90, -180), ...arc(13, 20, 1.5, 180, 90), [16.5, 21.5]] },
  { colour: [0xf2, 0xc4, 0x6b], width: 5.6, points: [[24, 24], [24, 24]] },
];
function distance(x, y, [ax, ay], [bx, by]) {
  const length = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = length ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length)) : 0;
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
}

/** `share` is the part of the area that the mark takes; `corner` the rounding of the background in units of 32. */
function png(size, share, corner) {
  const unit = 32 / size;
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5) * unit;
      const y = (py + 0.5) * unit;
      const qx = Math.max(Math.abs(x - 16) - 16 + corner, 0);
      const qy = Math.max(Math.abs(y - 16) - 16 + corner, 0);
      const alpha = corner ? Math.max(0, Math.min(1, (corner - Math.hypot(qx, qy)) / unit + 0.5)) : 1;
      let colour = BACK;
      const mx = (x - 16) / share + 16;
      const my = (y - 16) / share + 16;
      for (const shape of SHAPES) {
        let near = Infinity;
        for (let i = 1; i < shape.points.length; i++) near = Math.min(near, distance(mx, my, shape.points[i - 1], shape.points[i]));
        const cover = Math.max(0, Math.min(1, ((shape.width / 2 - near) * share) / unit + 0.5));
        if (cover) colour = colour.map((value, i) => value + (shape.colour[i] - value) * cover);
      }
      rows.set([...colour.map(Math.round), Math.round(alpha * 255)], py * (size * 4 + 1) + 1 + px * 4);
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const folder = join(root, 'public', 'icons');
mkdirSync(folder, { recursive: true });
for (const [name, size, share, corner] of [['icon-192', 192, 0.8, 7], ['icon-512', 512, 0.8, 7], ['maskable-512', 512, 0.62, 0], ['apple-180', 180, 0.72, 0]]) {
  writeFileSync(join(folder, `${name}.png`), png(size, share, corner));
}
console.log('Four icons were written to public/icons.');
