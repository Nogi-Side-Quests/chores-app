// Draws the app icon (a crooked little house) as PNGs with no image libraries: a tiny
// polygon rasterizer + Node's zlib for the PNG encoding. Run: node scripts/make-icons.js
import zlib from 'node:zlib';
import fs from 'node:fs';

const rot = (pts, deg, cx, cy) => pts.map(([x, y]) => {
  const a = (deg * Math.PI) / 180;
  return [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)];
});
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const inside = (pts, x, y) => {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]; const [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};

function draw(size, pad) {
  const s = (v) => pad + (v * (size - 2 * pad)) / 100; // shapes on a 0..100 grid
  const P = (pts) => pts.map(([x, y]) => [s(x), s(y)]);
  const c = size / 2;
  const shapes = [
    ['#141019', P(rect(19, 43, 62, 46))],           // body outline
    ['#ffb020', P(rect(22, 46, 56, 40))],           // body
    ['#5aa9ff', rot(P(rect(63, 14, 9, 22)), 18, s(67), s(25))], // chimney
    ['#141019', rot(P([[50, 8], [90, 48], [10, 48]]), -9, c, s(30))], // roof outline
    ['#ff5c8a', rot(P([[50, 13], [84, 46], [16, 46]]), -9, c, s(30))], // roof
    ['#fff27a', rot(P(rect(28, 52, 15, 13)), 12, s(35), s(58))], // crooked window
    ['#fff27a', P(rect(58, 52, 14, 13))],
    ['#9b5cff', P(rect(44, 66, 13, 20))],           // door
  ];
  const bg = [0x9b, 0x5c, 0xff];
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let col = bg;
      for (const [fill, pts] of shapes) if (inside(pts, x + 0.5, y + 0.5)) col = hex(fill);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = col[0]; raw[o + 1] = col[1]; raw[o + 2] = col[2]; raw[o + 3] = 255;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let k = n; for (let i = 0; i < 8; i++) k = k & 1 ? 0xedb88320 ^ (k >>> 1) : k >>> 1; return k >>> 0; });
  const crc = (buf) => { let k = 0xffffffff; for (const b of buf) k = crcTable[(k ^ b) & 0xff] ^ (k >>> 8); return (k ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c2 = Buffer.alloc(4); c2.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c2]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

fs.writeFileSync('public/icons/icon-192.png', draw(192, 10));
fs.writeFileSync('public/icons/icon-512.png', draw(512, 26));
fs.writeFileSync('public/icons/icon-maskable-512.png', draw(512, 90)); // safe zone for Android masks
console.log('icons written');
