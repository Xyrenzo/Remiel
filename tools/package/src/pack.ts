// Offline package: collect files, write manifest.json + SHA256SUMS, check the ТЗ §7 size limit,
// split an archive for hosting limits, verify a built or downloaded package.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { copyFile, mkdir, open, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { safeRelative, sha256File, type Asset } from './assets.ts';

export interface LicenseRule { prefix: string; license: string; attribution: string }
export interface Component {
  id: string; from: 'repo' | 'assets'; path: string; dest: string; counted: boolean; required: boolean;
}
export interface PackageConfig {
  name: string; version: string; product: string; track: string;
  sizeLimitBytes: number; partSizeBytes: number;
  dataDate: { file: string; keys: string[] };
  components: Component[];
  requiredFiles: string[];
  /** Packaged documents that must not contain `TODO(release)` in a release. */
  finalDocuments?: string[];
  licenseRules: LicenseRule[];
}
export interface ManifestFile {
  path: string; bytes: number; sha256: string; component: string; counted: boolean;
  license: string; attribution: string;
}
export interface Manifest {
  name: string; version: string; product: string; track: string;
  dataDate: string | null; commit: string | null; builtAt: string | null; release: boolean;
  sizeLimitBytes: number; countedBytes: number; totalBytes: number; withinLimit: boolean;
  licenses: string[]; warnings: string[]; files: ManifestFile[];
}

const IGNORED = new Set(['.DS_Store', 'Thumbs.db', 'node_modules', '__pycache__', '.gitkeep']);
const IGNORED_SUFFIX = ['.partial', '.sqlite', '.sqlite-wal', '.sqlite-shm', '.pbf', '.key', '.env'];
const MAX_PACKAGE_BYTES = 4_000_000_000;

/** Sorted, forward-slash relative paths. Symlinks are rejected: they could pull in files from elsewhere. */
export function walk(dir: string, base = ''): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(dir, base)).sort()) {
    if (IGNORED.has(name) || IGNORED_SUFFIX.some((s) => name.endsWith(s))) continue;
    const rel = base ? `${base}/${name}` : name;
    const info = lstatSync(join(dir, rel));
    if (info.isSymbolicLink()) throw new Error(`symlink not allowed in a package: ${rel}`);
    if (info.isDirectory()) out.push(...walk(dir, rel));
    else out.push(rel);
  }
  return out;
}

export function matchLicense(path: string, rules: LicenseRule[]): LicenseRule | undefined {
  let best: LicenseRule | undefined;
  for (const r of rules) {
    if (path.startsWith(r.prefix) && (!best || r.prefix.length > best.prefix.length)) best = r;
  }
  return best;
}

export function readDataDate(repoRoot: string, spec: PackageConfig['dataDate']): string | null {
  const file = join(repoRoot, spec.file);
  if (!existsSync(file)) return null;
  const json = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  for (const key of spec.keys) {
    const v = json[key];
    if (typeof v === 'string' && v !== '') return v;
  }
  return null;
}

export interface BuildOptions {
  config: PackageConfig; repoRoot: string; assetsDir: string; assets: Asset[]; outDir: string;
  apkFile?: string | undefined;
  commit: string | null; builtAt: string | null; dataDate: string | null;
  /** Release mode fails on every problem; absent optional components stay warnings. */
  release: boolean;
}

export async function buildPackage(o: BuildOptions): Promise<Manifest> {
  if (existsSync(o.outDir) && readdirSync(o.outDir).length > 0) throw new Error(`output directory is not empty: ${o.outDir}`);
  const problems: string[] = [];
  /** Reported in the manifest but never blocking. */
  const notes: string[] = [];
  const planned = new Map<string, { src: string; component: Component; asset?: Asset }>();
  const add = (dest: string, src: string, component: Component, asset?: Asset) => {
    safeRelative(dest);
    if (dest === 'manifest.json' || dest === 'SHA256SUMS') throw new Error(`reserved package path: ${dest}`);
    if (planned.has(dest)) throw new Error(`two components write ${dest}`);
    planned.set(dest, { src, component, ...(asset ? { asset } : {}) });
  };

  for (const c of o.config.components) {
    if (c.from === 'assets') {
      if (o.assets.length === 0 && c.required) problems.push('no model/tile assets declared in data/manifests/*.json');
      for (const a of o.assets) {
        const src = join(o.assetsDir, a.path);
        if (!existsSync(src)) throw new Error(`asset not staged: ${a.path} (run stage-assets --out ${o.assetsDir})`);
        add(a.path, src, c, a);
      }
      continue;
    }
    const apkOverride = c.id === 'apk' ? o.apkFile : undefined;
    const src = apkOverride ?? join(o.repoRoot, c.path);
    if (apkOverride && (!existsSync(src) || !statSync(src).isFile())) throw new Error(`APK file missing: ${src}`);
    if (!existsSync(src)) {
      if (c.required) problems.push(`missing required component "${c.id}" (${c.path})`);
      else notes.push(`optional component "${c.id}" absent (${c.path})`);
    } else if (statSync(src).isDirectory()) {
      for (const rel of walk(src)) add(c.dest ? `${c.dest}/${rel}` : rel, join(src, rel), c);
    } else {
      add(c.dest, src, c);
    }
  }
  for (const f of o.config.requiredFiles) {
    if (!planned.has(f)) problems.push(`missing required file ${f}`);
  }
  for (const doc of o.config.finalDocuments ?? []) {
    const entry = planned.get(doc);
    if (entry && readFileSync(entry.src, 'utf8').includes('TODO(release)')) problems.push(`unfinished placeholders in ${doc}`);
  }
  if (!o.dataDate) problems.push('data date unknown (set data/manifests/geo.json "data_date" or pass --data-date)');
  if (!o.commit) problems.push('git commit unknown or working tree dirty');

  // Fail before copying: models are large and a rejected release must not leave a half-built package.
  if (o.release && problems.length > 0) throw new Error(`release package rejected:\n- ${problems.join('\n- ')}`);

  const plannedBytes = [...planned.values()].reduce((sum, { src, component }) =>
    sum + (component.counted ? statSync(src).size : 0), 0);
  if (plannedBytes > o.config.sizeLimitBytes) throw new Error(`package too large: ${plannedBytes} > ${o.config.sizeLimitBytes} bytes`);

  const files: ManifestFile[] = [];
  for (const path of [...planned.keys()].sort()) {
    const { src, component, asset } = planned.get(path)!;
    const rule = asset ? { license: asset.license, attribution: asset.source } : matchLicense(path, o.config.licenseRules);
    if (!rule) throw new Error(`no licence rule for ${path}`);
    const dest = join(o.outDir, path);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(src, dest);
    // Hash the copy: the manifest describes exactly what ships.
    const bytes = statSync(dest).size;
    const sha256 = await sha256File(dest);
    if (asset && (bytes !== asset.bytes || sha256 !== asset.sha256)) throw new Error(`asset differs from source manifest: ${path}`);
    files.push({
      path, bytes, sha256, component: component.id,
      counted: component.counted, license: rule.license, attribution: rule.attribution,
    });
  }

  const countedBytes = files.reduce((n, f) => n + (f.counted ? f.bytes : 0), 0);
  const totalBytes = files.reduce((n, f) => n + f.bytes, 0);
  const withinLimit = countedBytes <= o.config.sizeLimitBytes;
  if (!withinLimit) throw new Error(`package too large: ${countedBytes} > ${o.config.sizeLimitBytes} bytes`);

  const manifest: Manifest = {
    name: o.config.name, version: o.config.version, product: o.config.product, track: o.config.track,
    dataDate: o.dataDate, commit: o.commit, builtAt: o.builtAt, release: o.release,
    sizeLimitBytes: o.config.sizeLimitBytes, countedBytes, totalBytes, withinLimit,
    licenses: [...new Set(files.map((f) => f.license))].sort(),
    warnings: [...problems, ...notes], files,
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const sums = files.map((f) => `${f.sha256}  ${f.path}`);
  sums.push(`${createHash('sha256').update(manifestText).digest('hex')}  manifest.json`);
  const sumsText = `${sums.join('\n')}\n`;
  const unpackedBytes = totalBytes + Buffer.byteLength(manifestText) + Buffer.byteLength(sumsText);
  if (unpackedBytes > MAX_PACKAGE_BYTES) {
    throw new Error(`package with metadata too large: ${unpackedBytes} > ${MAX_PACKAGE_BYTES} bytes`);
  }
  await writeFile(join(o.outDir, 'manifest.json'), manifestText);
  await writeFile(join(o.outDir, 'SHA256SUMS'), sumsText);
  return manifest;
}

/** Returns a list of problems; empty means every listed file is intact and nothing extra is present. */
export async function verifyPackage(dir: string): Promise<string[]> {
  const manifestText = readFileSync(join(dir, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestText) as Manifest;
  const errors: string[] = [];
  const listed = new Set<string>(['manifest.json', 'SHA256SUMS']);
  let counted = 0;
  let total = 0;
  for (const f of manifest.files) {
    safeRelative(f.path);
    if (listed.has(f.path)) throw new Error(`duplicate or reserved manifest path: ${f.path}`);
    listed.add(f.path);
    const file = join(dir, f.path);
    if (!existsSync(file)) { errors.push(`missing: ${f.path}`); continue; }
    const size = statSync(file).size;
    total += size;
    if (f.counted) counted += size;
    if (size !== f.bytes) errors.push(`size mismatch: ${f.path}`);
    else if ((await sha256File(file)) !== f.sha256) errors.push(`sha256 mismatch: ${f.path}`);
  }
  for (const rel of walk(dir)) if (!listed.has(rel)) errors.push(`not in manifest: ${rel}`);
  const sums = manifest.files.map((f) => `${f.sha256}  ${f.path}`);
  sums.push(`${createHash('sha256').update(manifestText).digest('hex')}  manifest.json`);
  const sumsPath = join(dir, 'SHA256SUMS');
  const sumsText = existsSync(sumsPath) ? readFileSync(sumsPath, 'utf8') : '';
  if (sumsText !== `${sums.join('\n')}\n`) {
    errors.push('SHA256SUMS does not match manifest');
  }
  if (counted !== manifest.countedBytes || total !== manifest.totalBytes) errors.push('byte totals differ from manifest');
  if (counted > manifest.sizeLimitBytes) errors.push(`size limit exceeded: ${counted}`);
  const unpackedBytes = total + Buffer.byteLength(manifestText) + Buffer.byteLength(sumsText);
  if (unpackedBytes > MAX_PACKAGE_BYTES) errors.push(`size limit exceeded with metadata: ${unpackedBytes}`);
  return errors;
}

/** Splits `file` into file.part000.. of at most partSize bytes. Returns [] when it already fits. */
export async function splitFile(file: string, partSize: number): Promise<string[]> {
  if (!Number.isSafeInteger(partSize) || partSize <= 0) throw new Error('partSize must be a positive integer');
  const size = statSync(file).size;
  if (size <= partSize) return [];
  const parts: string[] = [];
  for (let offset = 0, i = 0; offset < size; offset += partSize, i++) {
    const part = `${file}.part${String(i).padStart(3, '0')}`;
    const out = createWriteStream(part);
    for await (const chunk of createReadStream(file, { start: offset, end: Math.min(offset + partSize, size) - 1 })) {
      if (!out.write(chunk)) await once(out, 'drain');
    }
    out.end();
    await finished(out);
    parts.push(part);
  }
  return parts;
}

export async function joinFiles(parts: string[], dest: string): Promise<void> {
  const out = await open(dest, 'w');
  try {
    for (const part of parts) {
      for await (const chunk of createReadStream(part)) await out.write(chunk as Buffer);
    }
  } finally {
    await out.close();
  }
}
