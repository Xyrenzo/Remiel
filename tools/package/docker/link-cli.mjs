// Docker build step: records which entry file `safetrip` runs.
// Contract with CORE: apps/cli/package.json declares bin.safetrip.
// Usage: node link-cli.mjs <appDir> <allowStub 0|1>
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [appDir, allowStub] = process.argv.slice(2);
const manifest = join(appDir, 'apps/cli/package.json');
let entry;
if (existsSync(manifest)) {
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
  const bin = pkg.bin?.safetrip;
  if (!bin) throw new Error('apps/cli/package.json must declare "bin": { "safetrip": "<file>" }');
  entry = join(appDir, 'apps/cli', bin);
  if (!existsSync(entry)) throw new Error(`bin.safetrip points to a missing file: ${entry}`);
} else if (allowStub === '1') {
  entry = join(appDir, 'tools/package/docker/safetrip-stub.mjs');
  console.warn('WARNING: apps/cli is absent - this image contains the STUB CLI and must not be submitted.');
} else {
  throw new Error('apps/cli is absent. For packaging tests only: --build-arg ALLOW_STUB=1');
}
writeFileSync(join(appDir, '.cli-path'), entry);
