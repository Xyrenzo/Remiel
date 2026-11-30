// Runs the CLI of a built image on files of this checkout, under the ТЗ limits, so that
// `tools/eval/evaluate.py` can drive the container like a local command:
//   python tools/eval/evaluate.py --split val --workdir dist/eval-docker --cli '["node","tools/package/src/docker-cli.ts"]'
// Image: REMIEL_IMAGE (default `remiel`).
// Host paths under the repository are rewritten to the mount point /repo; --workdir must be inside it.
import { spawnSync } from 'node:child_process';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
const PATH_FLAGS = new Set(['--trips', '--questions', '--graph', '--kb', '--out', '--input']);
const argv = process.argv.slice(2);
const args = argv.map((arg, i) => {
  if (!PATH_FLAGS.has(argv[i - 1] ?? '')) return arg;
  const rel = relative(root, resolve(arg));
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error(`path outside the repository: ${arg}`);
  return `/repo/${rel.split(sep).join('/')}`;
});
const run = spawnSync('docker', [
  'run', '--rm', '--network', 'none', '--cpus', '4', '--memory', process.env['REMIEL_DOCKER_MEMORY'] ?? '8g',
  '-v', `${root}:/repo`, process.env['REMIEL_IMAGE'] ?? 'remiel', ...args,
], { stdio: 'inherit' });
if (run.error) throw run.error;
process.exit(run.status ?? 1);
