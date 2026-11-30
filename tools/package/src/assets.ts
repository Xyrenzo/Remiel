// Large artifacts (models, tiles, indexes) described by data/manifests/*.json.
// Only node: built-ins: this file also runs inside the bare `docker build` fetch stage.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { copyFile, link, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { execFileSync } from 'node:child_process';

export type AssetTarget = 'docker' | 'android' | 'tiles';

export interface Asset {
  /** Destination, relative to the staging root, forward slashes: "models/org/name/file.onnx". */
  path: string;
  /** Location inside the shared cache when it differs from `path`. */
  cachePath?: string;
  /** Pinned download URL (revision pin). Absent = build product, must already be in the cache. */
  url?: string;
  sha256: string;
  bytes: number;
  license: string;
  source: string;
  targets: AssetTarget[];
}

/** Rejects absolute paths and traversal: manifest content must not write outside its root. */
export function safeRelative(path: string): string {
  const parts = path.split('/');
  if (path === '' || isAbsolute(path) || /[\\:]/u.test(path) || parts.some((p) => p === '' || p === '.' || p === '..')) {
    throw new Error(`unsafe relative path: ${JSON.stringify(path)}`);
  }
  return path;
}

export function parseAssets(json: unknown, origin: string): Asset[] {
  const list = (json as { assets?: unknown } | null)?.assets;
  if (list === undefined) return []; // other manifests in data/manifests may only record provenance
  if (!Array.isArray(list)) throw new Error(`${origin}: "assets" must be an array`);
  return list.map((raw, i) => {
    const a = raw as Partial<Asset>;
    const where = `${origin} assets[${i}]`;
    for (const key of ['path', 'sha256', 'license', 'source'] as const) {
      if (typeof a[key] !== 'string' || a[key] === '') throw new Error(`${where}: missing "${key}"`);
    }
    if (!/^[0-9a-f]{64}$/u.test(a.sha256!)) throw new Error(`${where}: sha256 must be 64 lowercase hex chars`);
    if (!Number.isSafeInteger(a.bytes) || a.bytes! < 0) throw new Error(`${where}: "bytes" must be an integer`);
    if (!Array.isArray(a.targets) || a.targets.length === 0) throw new Error(`${where}: "targets" must be non-empty`);
    safeRelative(a.path!);
    if (a.cachePath !== undefined) safeRelative(a.cachePath);
    if (a.url !== undefined && !a.url.startsWith('https://')) throw new Error(`${where}: url must be https`);
    return a as Asset;
  });
}

export function loadAssets(manifestDir: string): Asset[] {
  if (!existsSync(manifestDir)) return [];
  const byPath = new Map<string, Asset>();
  for (const name of readdirSync(manifestDir).filter((n) => n.endsWith('.json')).sort()) {
    const json: unknown = JSON.parse(readFileSync(join(manifestDir, name), 'utf8'));
    const assets = parseAssets(json, name);
    if (name === 'models.json') {
      const targetsByRole: Record<string, AssetTarget> = {
        'docker-embedder': 'docker',
        'android-web-embedder': 'android',
      };
      const { models = [] } = json as {
        models?: Array<{ role: string; repository: string; revision: string; license: string; license_source: string;
          files: Array<{ path: string; bytes: number; sha256: string }> }>;
      };
      for (const model of models) {
        const target = targetsByRole[model.role];
        if (!target) continue;
        assets.push(...parseAssets({ assets: model.files.map((file) => ({
          ...file,
          path: `models/${model.repository}/${file.path}`,
          url: `https://huggingface.co/${model.repository}/resolve/${model.revision}/${file.path}`,
          license: model.license,
          source: model.license_source,
          targets: [target],
        })) }, name));
      }
    }
    for (const asset of assets) {
      const prev = byPath.get(asset.path);
      if (prev && prev.sha256 !== asset.sha256) throw new Error(`conflicting sha256 for ${asset.path}`);
      byPath.set(asset.path, asset);
    }
  }
  return [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

/** REMIEL_CACHE, else `.cache/` of the main checkout (shared by all git worktrees). */
export function defaultCacheDir(repoRoot: string): string {
  if (process.env['REMIEL_CACHE']) return resolve(process.env['REMIEL_CACHE']);
  try {
    const common = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const shared = join(dirname(resolve(repoRoot, common)), '.cache');
    if (existsSync(shared)) return shared;
  } catch {
    // not a git checkout (docker fetch stage)
  }
  return join(repoRoot, '.cache');
}

async function download(url: string, dest: string): Promise<void> {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status} for ${url}`);
  const tmp = `${dest}.partial`;
  await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), createWriteStream(tmp));
  await rename(tmp, dest);
}

async function verifyFile(file: string, asset: Asset): Promise<void> {
  const size = statSync(file).size;
  if (size !== asset.bytes) throw new Error(`${asset.path}: size ${size} != manifest ${asset.bytes} (${file})`);
  const digest = await sha256File(file);
  if (digest !== asset.sha256) throw new Error(`${asset.path}: sha256 ${digest} != manifest ${asset.sha256} (${file})`);
}

export interface StageOptions {
  assets: Asset[];
  outDir: string;
  cacheDir: string;
  fetchMissing: boolean;
  log?: (line: string) => void;
}

/** Materializes assets under outDir (hardlink when possible) and verifies every file. */
export async function stageAssets({ assets, outDir, cacheDir, fetchMissing, log = () => {} }: StageOptions): Promise<void> {
  await mkdir(outDir, { recursive: true });
  for (const asset of assets) {
    const cached = join(cacheDir, asset.cachePath ?? asset.path);
    if (!existsSync(cached)) {
      if (!fetchMissing || !asset.url) {
        throw new Error(`${asset.path}: not in cache (${cached})${asset.url ? '; run with --fetch' : ' and has no url'}`);
      }
      log(`fetch ${asset.url}`);
      await mkdir(dirname(cached), { recursive: true });
      await download(asset.url, cached);
    }
    await verifyFile(cached, asset);
    const dest = join(outDir, asset.path);
    await mkdir(dirname(dest), { recursive: true });
    await rm(dest, { force: true });
    try {
      await link(cached, dest);
    } catch {
      await copyFile(cached, dest);
    }
    log(`ok ${asset.path} (${asset.bytes} bytes)`);
  }
}
