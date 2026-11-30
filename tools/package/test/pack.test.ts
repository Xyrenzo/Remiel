import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { parseAssets, safeRelative, stageAssets, type Asset } from '../src/assets.ts';
import { buildPackage, joinFiles, splitFile, verifyPackage, type PackageConfig } from '../src/pack.ts';

const temps: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'remiel-pack-')); temps.push(d); return d; };
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const put = (root: string, path: string, body: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), body);
};

const config = (limit = 1000): PackageConfig => ({
  name: 'pkg', version: '1', product: 'Remiel', track: 'SafeTrip Mangystau',
  sizeLimitBytes: limit, partSizeBytes: 100,
  dataDate: { file: 'x', keys: [] },
  components: [
    { id: 'data', from: 'repo', path: 'data', dest: 'data', counted: true, required: true },
    { id: 'assets', from: 'assets', path: '', dest: '', counted: true, required: true },
  ],
  requiredFiles: ['data/a.csv'],
  licenseRules: [
    { prefix: 'data/', license: 'team', attribution: 'team' },
    { prefix: 'data/geo/', license: 'ODbL-1.0', attribution: 'OSM' },
  ],
});
const model: Asset = {
  path: 'models/m.bin', sha256: sha('model'), bytes: 5, license: 'MIT', source: 'src', targets: ['docker'],
};

async function build(limit = 1000, release = true) {
  const repo = temp(), cache = temp(), assetsDir = temp(), outDir = join(temp(), 'out');
  put(repo, 'data/a.csv', 'a,b\n');
  put(repo, 'data/geo/roads.geojson', '{}');
  put(cache, 'models/m.bin', 'model');
  await stageAssets({ assets: [model], outDir: assetsDir, cacheDir: cache, fetchMissing: false });
  const manifest = await buildPackage({
    config: config(limit), repoRoot: repo, assetsDir, assets: [model], outDir,
    commit: 'abc', builtAt: '2026-11-29T00:00:00+05:00', dataDate: '2026-11-27', release,
  });
  return { manifest, outDir };
}

test('manifest lists files with hashes, sizes and the most specific licence', async () => {
  const { manifest, outDir } = await build();
  assert.deepEqual(manifest.files.map((f) => [f.path, f.license]), [
    ['data/a.csv', 'team'], ['data/geo/roads.geojson', 'ODbL-1.0'], ['models/m.bin', 'MIT'],
  ]);
  assert.equal(manifest.countedBytes, 4 + 2 + 5);
  assert.equal(manifest.files[2]!.sha256, sha('model'));
  assert.deepEqual(await verifyPackage(outDir), []);
  const sums = readFileSync(join(outDir, 'SHA256SUMS'), 'utf8').trim().split('\n');
  assert.equal(sums.length, 4);
});

test('verify detects modified and extra files', async () => {
  const { outDir } = await build();
  writeFileSync(join(outDir, 'models/m.bin'), 'MODEL');
  writeFileSync(join(outDir, 'extra.txt'), 'x');
  assert.deepEqual(await verifyPackage(outDir), ['sha256 mismatch: models/m.bin', 'not in manifest: extra.txt']);
});

test('verify detects modifications to the checksum file', async () => {
  const { outDir } = await build();
  writeFileSync(join(outDir, 'SHA256SUMS'), '');
  assert.deepEqual(await verifyPackage(outDir), ['SHA256SUMS does not match manifest']);
});

test('size limit is inclusive and enforced even outside release mode', async () => {
  await build(11);
  await assert.rejects(build(10, false), /package too large: 11 > 10/u);
});

test('release rejects a missing data date; draft only warns', async () => {
  const repo = temp();
  put(repo, 'data/a.csv', 'x');
  const options = {
    config: config(), repoRoot: repo, assetsDir: temp(), assets: [], commit: 'abc', builtAt: null, dataDate: null,
  };
  await assert.rejects(buildPackage({ ...options, outDir: join(temp(), 'o'), release: true }), /data date unknown/u);
  const draft = await buildPackage({ ...options, outDir: join(temp(), 'o'), release: false });
  assert.equal(draft.warnings.length, 2);
});

test('release rejects unfinished placeholders in packaged documents', async () => {
  const repo = temp();
  put(repo, 'data/a.csv', 'TODO(release): fill');
  await assert.rejects(buildPackage({
    config: { ...config(), finalDocuments: ['data/a.csv'] }, repoRoot: repo, assetsDir: temp(), assets: [],
    outDir: join(temp(), 'o'), commit: 'abc', builtAt: null, dataDate: 'd', release: true,
  }), /unfinished placeholders in data.a[.]csv/u);
});

test('an absent optional component does not block a release', async () => {
  const repo = temp();
  put(repo, 'data/a.csv', 'x');
  const base = config();
  const manifest = await buildPackage({
    config: { ...base, components: [base.components[0]!, { id: 'apk', from: 'repo', path: 'no.apk', dest: 'app/x.apk', counted: true, required: false }] },
    repoRoot: repo, assetsDir: temp(), assets: [], outDir: join(temp(), 'o'),
    commit: 'abc', builtAt: null, dataDate: 'd', release: true,
  });
  assert.deepEqual(manifest.warnings, ['optional component "apk" absent (no.apk)']);
});

test('stageAssets rejects a corrupted cache file', async () => {
  const cache = temp();
  put(cache, 'models/m.bin', 'MODEL');
  await assert.rejects(stageAssets({ assets: [model], outDir: temp(), cacheDir: cache, fetchMissing: false }), /sha256/u);
});

test('manifest paths cannot escape their root', () => {
  for (const bad of ['../x', '/x', 'a/../b', 'C:/x', 'a\\b', '']) assert.throws(() => safeRelative(bad), /unsafe/u);
  assert.throws(() => parseAssets({ assets: [{ ...model, url: 'http://example.org/m' }] }, 't'), /https/u);
});

test('split and join round-trip', async () => {
  const dir = temp();
  const file = join(dir, 'a.bin');
  const body = Buffer.from(Array.from({ length: 250 }, (_, i) => i));
  writeFileSync(file, body);
  assert.deepEqual(await splitFile(file, 250), []);
  const parts = await splitFile(file, 100);
  assert.equal(parts.length, 3);
  await joinFiles(parts, join(dir, 'b.bin'));
  assert.deepEqual(readFileSync(join(dir, 'b.bin')), body);
});
