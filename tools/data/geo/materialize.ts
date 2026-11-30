// node tools/data/geo/materialize.ts [repo-root]
// Unpacks the committed data/geo/roads.geojson.gz and checks it against data/manifests/geo.json.
// Only node: built-ins, no network.
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

const root = resolve(process.argv[2] ?? join(import.meta.dirname, '../../..'));
const { graph } = JSON.parse(readFileSync(join(root, 'data/manifests/geo.json'), 'utf8')) as {
  graph: { packed: string; unpacked: string; bytes: number; sha256: string };
};
const data = gunzipSync(readFileSync(join(root, graph.packed)));
const sha256 = createHash('sha256').update(data).digest('hex');
if (data.length !== graph.bytes || sha256 !== graph.sha256) {
  throw new Error(`${graph.packed}: ${data.length} bytes, sha256 ${sha256} differ from data/manifests/geo.json`);
}
const target = join(root, graph.unpacked);
writeFileSync(`${target}.partial`, data);
renameSync(`${target}.partial`, target);
console.log(`ok ${graph.unpacked} (${data.length} bytes, sha256 ${sha256})`);
