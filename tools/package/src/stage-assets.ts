// node tools/package/src/stage-assets.ts --out dist/assets-docker [--target docker] [--fetch] [--cache DIR]
import { rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { defaultCacheDir, loadAssets, stageAssets, type AssetTarget } from './assets.ts';

const root = resolve(import.meta.dirname, '../../..');
const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    cache: { type: 'string' },
    manifests: { type: 'string' },
    target: { type: 'string', multiple: true },
    fetch: { type: 'boolean', default: false },
    clean: { type: 'boolean', default: false },
    'allow-lexical': { type: 'boolean', default: false },
  },
});
if (!values.out) {
  console.error('usage: stage-assets --out DIR [--target docker|android|tiles]... [--fetch] [--cache DIR] [--clean] [--allow-lexical]');
  process.exit(2);
}
const outDir = resolve(values.out);
const all = loadAssets(values.manifests ? resolve(values.manifests) : join(root, 'data/manifests'));
const targets = values.target as AssetTarget[] | undefined;
const cacheDir = values.cache ? resolve(values.cache) : defaultCacheDir(root);
let assets = targets ? all.filter((a) => a.targets.some((t) => targets.includes(t))) : all;
if (values['allow-lexical']) {
  if (targets?.length !== 1 || targets[0] !== 'docker' || values.fetch || !values.clean) {
    throw new Error('--allow-lexical requires --target docker --clean and cache-only staging');
  }
  if (!assets.length || assets.some((asset) => !existsSync(join(cacheDir, asset.cachePath ?? asset.path)))) {
    console.warn('Docker model set unavailable in cache; image will use lexical retrieval');
    assets = [];
  }
}
// --clean only ever removes a directory this tool is meant to own.
if (values.clean) {
  const rel = relative(join(root, 'dist'), outDir);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error('--clean is only allowed in a subdirectory of <repo>/dist');
  }
  await rm(outDir, { recursive: true, force: true });
}
await stageAssets({
  assets, outDir, fetchMissing: values.fetch,
  cacheDir,
  log: (line) => console.log(line),
});
console.log(`staged ${assets.length} asset(s), ${assets.reduce((n, a) => n + a.bytes, 0)} bytes -> ${outDir}`);
