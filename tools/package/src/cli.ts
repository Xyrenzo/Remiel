// node tools/package/src/cli.ts build [--release] [--out DIR] [--assets DIR] [--apk FILE] [--part-size N] [--data-date D]
// node tools/package/src/cli.ts verify <package-dir>
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadAssets, sha256File } from './assets.ts';
import { buildPackage, readDataDate, splitFile, verifyPackage, type PackageConfig } from './pack.ts';

const root = resolve(import.meta.dirname, '../../..');
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string' },
    assets: { type: 'string' },
    apk: { type: 'string' },
    config: { type: 'string' },
    'data-date': { type: 'string' },
    'part-size': { type: 'string' },
    release: { type: 'boolean', default: false },
    'no-archive': { type: 'boolean', default: false },
  },
});

function git(...args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

const command = positionals[0];
if (command === 'verify') {
  const dir = positionals[1];
  if (!dir) throw new Error('usage: verify <package-dir>');
  const errors = await verifyPackage(resolve(dir));
  if (errors.length > 0) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
  console.log('package OK');
} else if (command === 'build') {
  const config = JSON.parse(readFileSync(values.config ?? join(root, 'tools/package/package.config.json'), 'utf8')) as PackageConfig;
  const base = resolve(values.out ?? join(root, 'dist/release'));
  const name = `${config.name}-${config.version}`;
  const stageDir = join(base, name);
  execFileSync(process.execPath, [join(root, 'tools/data/geo/materialize.ts'), root], { stdio: 'inherit' });
  // Only previous outputs of this tool (same name prefix) are replaced.
  await rm(stageDir, { recursive: true, force: true });
  // Untracked files count: they could be packaged without being part of the recorded commit.
  const dirty = git('status', '--porcelain') !== '';
  const commit = dirty ? null : git('rev-parse', 'HEAD');
  const manifest = await buildPackage({
    config, repoRoot: root, outDir: stageDir,
    assetsDir: resolve(values.assets ?? join(root, 'dist/assets')),
    apkFile: values.apk ? resolve(values.apk) : undefined,
    assets: loadAssets(join(root, 'data/manifests')),
    commit, builtAt: git('show', '-s', '--format=%cI', 'HEAD'),
    dataDate: values['data-date'] ?? readDataDate(root, config.dataDate),
    release: values.release,
  });
  for (const w of manifest.warnings) console.warn(`warning: ${w}`);
  console.log(`${manifest.files.length} files, counted ${manifest.countedBytes} / ${manifest.sizeLimitBytes} bytes -> ${stageDir}`);

  if (!values['no-archive']) {
    const archive = join(base, `${name}.tar.gz`);
    for (const old of readdirSync(base).filter((f) => f.startsWith(`${name}.tar.gz`))) await rm(join(base, old));
    // Relative paths only: GNU tar reads "C:\..." as a remote host.
    execFileSync('tar', ['-czf', basename(archive), name], { cwd: base, stdio: 'inherit' });
    const partSize = Number(values['part-size'] ?? config.partSizeBytes);
    const parts = await splitFile(archive, partSize);
    const lines: string[] = [];
    for (const f of [archive, ...parts]) {
      lines.push(`${await sha256File(f)}  ${basename(f)}`);
      console.log(`${basename(f)}  ${statSync(f).size} bytes`);
    }
    await writeFile(join(base, `${name}.sha256`), `${lines.join('\n')}\n`);
    // With parts, only the parts are uploaded; the first line still checks the reassembled archive.
    if (parts.length > 0) await rm(archive);
    console.log(lines.join('\n'));
  }
} else {
  console.error('usage: cli.ts build|verify');
  process.exit(2);
}
