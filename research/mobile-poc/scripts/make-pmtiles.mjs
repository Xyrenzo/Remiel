// Generates a tiny but >16 KiB PMTiles v3 archive (z0..z3, 85 tiles x 1 KiB, uncompressed)
// so that tiles beyond the first 16 KiB need a real byte-range read.
// Output: public/tiles/range-test.pmtiles + public/tiles/range-test.expected.json
import { writeFileSync, mkdirSync } from "node:fs";
import { zxyToTileId } from "pmtiles";

const TILE_BYTES = 1024, MAXZ = 3;
const tiles = [];
for (let z = 0; z <= MAXZ; z++) for (let x = 0; x < 1 << z; x++) for (let y = 0; y < 1 << z; y++) {
  const id = zxyToTileId(z, x, y);
  const buf = new Uint8Array(TILE_BYTES);
  const tag = new TextEncoder().encode(`TILE ${z}/${x}/${y}|`);
  buf.set(tag);
  for (let i = tag.length; i < TILE_BYTES; i++) buf[i] = (id * 31 + i * 7) & 0xff;
  let sum = 0; for (const b of buf) sum = (sum + b) >>> 0;
  tiles.push({ z, x, y, id, buf, sum });
}
tiles.sort((a, b) => a.id - b.id);

const varint = (n, out) => { while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); } out.push(n); };
const dir = [];
varint(tiles.length, dir);
let last = 0; for (const t of tiles) { varint(t.id - last, dir); last = t.id; }
for (const _ of tiles) varint(1, dir);              // run lengths
for (const _ of tiles) varint(TILE_BYTES, dir);     // lengths
tiles.forEach((t, i) => varint(i === 0 ? 0 + 1 : 0, dir)); // offsets: first = 0+1, rest contiguous (0)
const rootDir = Uint8Array.from(dir);
const meta = new TextEncoder().encode(JSON.stringify({ name: "remiel-range-test", description: "synthetic PMTiles for Capacitor Range-bug check" }));

const HEADER = 127;
const rootOff = HEADER, metaOff = rootOff + rootDir.length, dataOff = metaOff + meta.length, dataLen = tiles.length * TILE_BYTES;
const total = dataOff + dataLen;
const out = new Uint8Array(total);
const dv = new DataView(out.buffer);
out.set(new TextEncoder().encode("PMTiles"), 0); out[7] = 3;
const u64 = (o, v) => dv.setBigUint64(o, BigInt(v), true);
u64(8, rootOff); u64(16, rootDir.length); u64(24, metaOff); u64(32, meta.length);
u64(40, 0); u64(48, 0); u64(56, dataOff); u64(64, dataLen);
u64(72, tiles.length); u64(80, tiles.length); u64(88, tiles.length);
out[96] = 1;  // clustered
out[97] = 1;  // internal compression: none
out[98] = 1;  // tile compression: none
out[99] = 0;  // tile type: unknown
out[100] = 0; out[101] = MAXZ;
dv.setInt32(102, 50.0e7 | 0, true); dv.setInt32(106, 41.0e7 | 0, true);  // Mangystau-ish bbox
dv.setInt32(110, 56.0e7 | 0, true); dv.setInt32(114, 46.0e7 | 0, true);
out[118] = 0; dv.setInt32(119, 51.2e7 | 0, true); dv.setInt32(123, 43.65e7 | 0, true);
out.set(rootDir, rootOff); out.set(meta, metaOff);
tiles.forEach((t, i) => out.set(t.buf, dataOff + i * TILE_BYTES));

mkdirSync("public/tiles", { recursive: true });
writeFileSync("public/tiles/range-test.pmtiles", out);
const probe = [[0, 0, 0], [2, 1, 2], [3, 7, 7], [3, 5, 2]].map(([z, x, y]) => {
  const t = tiles.find((q) => q.z === z && q.x === x && q.y === y);
  const idx = tiles.indexOf(t);
  return { z, x, y, tile_id: t.id, byte_offset: dataOff + idx * TILE_BYTES, length: TILE_BYTES, sum: t.sum, prefix: `TILE ${z}/${x}/${y}|` };
});
writeFileSync("public/tiles/range-test.expected.json", JSON.stringify({ total_bytes: total, data_offset: dataOff, probe }, null, 2));
console.log(`range-test.pmtiles: ${total} bytes, ${tiles.length} tiles, data@${dataOff}`);
