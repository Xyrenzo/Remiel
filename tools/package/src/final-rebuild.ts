// One command for the final release: stage assets, docker build + smoke, strict package, then check
// the archive SHA-256, a clean extraction, `cli.ts verify` and the packaged APK.
// node tools/package/src/final-rebuild.ts --apk <file> [--skip-docker] [--image remiel]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { sha256File } from './assets.ts';
import { joinFiles, type Manifest } from './pack.ts';

const root = resolve(import.meta.dirname, '../../..');
const { values } = parseArgs({
  options: {
    apk: { type: 'string' },
    image: { type: 'string', default: 'remiel' },
    'skip-docker': { type: 'boolean', default: false },
  },
});
// No default APK: the release must never pick up a stale debug build by accident.
if (!values.apk || !existsSync(values.apk)) throw new Error('pass --apk <existing file>');
const apk = resolve(values.apk);

const run = (cmd: string, args: string[], cwd = root) => {
  console.log(`> ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd, stdio: 'inherit' });
};
const node = (script: string, ...args: string[]) => run(process.execPath, [join(root, script), ...args]);

if (execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim() !== '') {
  throw new Error('working tree is dirty: commit first, the release records HEAD');
}

node('tools/data/geo/materialize.ts');
node('tools/package/src/stage-assets.ts', '--out', 'dist/assets', '--clean');
if (!values['skip-docker']) {
  node('tools/package/src/stage-assets.ts', '--target', 'docker', '--out', 'dist/assets-docker', '--clean', '--allow-lexical');
  run('docker', ['build', '--build-context', 'assets=dist/assets-docker', '-t', values.image, '.']);
  node('tools/package/src/docker-smoke.ts', '--image', values.image);
}
node('tools/package/src/cli.ts', 'build', '--release', '--assets', 'dist/assets', '--apk', apk);

const config = JSON.parse(readFileSync(join(root, 'tools/package/package.config.json'), 'utf8')) as { name: string; version: string };
const name = `${config.name}-${config.version}`;
const release = join(root, 'dist/release');
const sums = readFileSync(join(release, `${name}.sha256`), 'utf8').trim().split('\n').map((line) => {
  const [hash = '', file = ''] = line.split('  ');
  return { hash, file };
});
const [archive, ...parts] = sums;
if (!archive) throw new Error('empty .sha256 file');
for (const part of parts) {
  if ((await sha256File(join(release, part.file))) !== part.hash) throw new Error(`sha256 mismatch: ${part.file}`);
}

const check = join(root, 'dist/release-check');
rmSync(check, { recursive: true, force: true });
mkdirSync(check, { recursive: true });
let archivePath = join(release, archive.file);
if (parts.length > 0) {
  archivePath = join(check, archive.file);
  await joinFiles(parts.map((p) => join(release, p.file)), archivePath);
}
if ((await sha256File(archivePath)) !== archive.hash) throw new Error(`sha256 mismatch: ${archive.file}`);
console.log(`archive sha256 OK: ${archive.hash} (${statSync(archivePath).size} bytes, ${parts.length} part(s))`);
// Relative paths only: GNU tar reads "C:\..." as a remote host.
run('tar', ['-xzf', parts.length > 0 ? archive.file : `../release/${archive.file}`], check);
node('tools/package/src/cli.ts', 'verify', join(check, name));

const manifest = JSON.parse(readFileSync(join(check, name, 'manifest.json'), 'utf8')) as Manifest;
const apkSha = await sha256File(apk);
if (manifest.files.find((f) => f.path === 'app/remiel.apk')?.sha256 !== apkSha) throw new Error('packaged APK differs from --apk');
if (!manifest.release || !manifest.commit || manifest.countedBytes > 4_000_000_000) throw new Error('manifest is not a valid release');
console.log(`commit ${manifest.commit}, data date ${manifest.dataDate}, ${manifest.files.length} files`);
console.log(`counted ${manifest.countedBytes} / ${manifest.sizeLimitBytes} bytes, total ${manifest.totalBytes} bytes`);
console.log(`APK ${statSync(apk).size} bytes, sha256 ${apkSha}`);
for (const w of manifest.warnings) console.log(`warning: ${w}`);
console.log('FINAL REBUILD OK');
