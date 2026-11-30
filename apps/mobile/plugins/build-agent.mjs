// Bundles the S10 PREDICT PSP agent into one IIFE for QuickJS inside TripAgentService and
// checks that Node (V8) and QuickJS (WASM) produce byte-identical results.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { copyFile, link, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { getQuickJS } from 'quickjs-emscripten';
import { obdPolicy } from './obd-policy.mjs';

const out = new URL('../android/app/build/generated/remiel-agent/agent/', import.meta.url);
const sourceRoot = fileURLToPath(new URL('../../../', import.meta.url));
const entry = 'packages/predict/psp-agent/index.ts';

const built = await build({
  entryPoints: [fileURLToPath(new URL('./agent-entry.ts', import.meta.url))],
  absWorkingDir: sourceRoot,
  bundle: true,
  platform: 'neutral',
  format: 'iife',
  globalName: 'RemielAgent',
  target: 'es2022',
  write: false,
});
const source = built.outputFiles[0].text;
const v8 = vm.createContext(Object.create(null));
vm.runInContext(source, v8, { timeout: 10_000 });
const reference = vm.runInContext('RemielAgent.parity()', v8, { timeout: 10_000 });
const wasm = (await getQuickJS()).newRuntime();
wasm.setMemoryLimit(64 * 1024 * 1024);
const qjs = wasm.newContext();
let result;
try {
  qjs.unwrapResult(qjs.evalCode(source)).dispose();
  const handle = qjs.unwrapResult(qjs.evalCode('RemielAgent.parity()'));
  try { result = qjs.getString(handle); }
  finally { handle.dispose(); }
} finally {
  qjs.dispose();
  wasm.dispose();
}

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const paritySha256 = sha256(reference);
if (result !== reference) throw new Error(`Agent parity mismatch (Node ${paritySha256}, QuickJS ${sha256(result)})`);

// ELM327 read-only allow-list of @remiel/vehicle; Android checks every native write against it.
const policy = obdPolicy();

await mkdir(out, { recursive: true });
const manifest = {
  engine: 'predict',
  entry,
  bytes: Buffer.byteLength(source),
  bundleSha256: sha256(source),
  paritySha256,
  quickjsSha256: sha256(result),
};
await Promise.all([
  writeFile(new URL('agent.js', out), source),
  writeFile(new URL('manifest.json', out), JSON.stringify(manifest)),
  writeFile(new URL('obd-allowlist.json', out), JSON.stringify(policy)),
]);
console.log(JSON.stringify(manifest));
console.log(`obd allow-list: ${policy.length} read-only commands (modes 01, 09 and adapter setup)`);

// Offline map archives (S5a basemap, MAP-TERRAIN hillshade/contours/satellite; kept outside git). The app
// reads them with HTTP Range from https://localhost/_tiles/<name> (TileRangeClient.java) and learns which
// ones are packaged from tiles/archives.json. Archives larger than REMIEL_MAX_ARCHIVE_MB are skipped.
const cache = process.env.REMIEL_CACHE ?? 'C:/Users/kwezz/.t3/projects/remiel/.cache';
const maxBytes = Number(process.env.REMIEL_MAX_ARCHIVE_MB ?? 700) * 1024 * 1024;
const archives = ['mangystau.pmtiles', 'mangystau-hillshade.pmtiles', 'mangystau-contours.pmtiles', 'mangystau-satellite-2016.pmtiles'];
const tiles = new URL('../android/app/build/generated/remiel-agent/public/tiles/', import.meta.url);
await rm(tiles, { recursive: true, force: true });
await mkdir(tiles, { recursive: true });
const packaged = [];
for (const name of archives) {
  const source = `${cache}/build/geo/${name}`;
  if (!existsSync(source)) {
    console.warn(`map archive: ${name} NOT bundled (missing in ${cache}/build/geo)`);
    continue;
  }
  const { size } = await stat(source);
  if (size > maxBytes) {
    console.warn(`map archive: ${name} NOT bundled, ${size} bytes > REMIEL_MAX_ARCHIVE_MB`);
    continue;
  }
  // A hard link avoids a second copy of hundreds of megabytes on disk; Gradle only reads the staged file.
  await link(source, new URL(name, tiles)).catch(() => copyFile(source, new URL(name, tiles)));
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(source)) hash.update(chunk);
  const sha = hash.digest('hex');
  packaged.push({ name, bytes: size, sha256: sha });
  console.log(`map archive: bundled ${name} ${size} bytes, sha256 ${sha}`);
}
await writeFile(new URL('archives.json', tiles), JSON.stringify({ archives: packaged }));
