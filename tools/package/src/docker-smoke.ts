// ТЗ §5/§7 smoke in Docker: --network none --cpus 4 --memory 8g, one output per input ID, time limits.
// node tools/package/src/docker-smoke.ts [--image remiel] [--allow-stub]
//      [--trips F --questions F [--graph F] | --no-graph]
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { checkOutputs, checkT001, readJsonl } from './smoke-checks.ts';

const root = resolve(import.meta.dirname, '../../..');
const samples = join(root, 'tools/package/samples');
const { values } = parseArgs({
  options: {
    image: { type: 'string', default: 'remiel' },
    trips: { type: 'string' },
    questions: { type: 'string' },
    graph: { type: 'string' },
    'no-graph': { type: 'boolean', default: false },
    'allow-stub': { type: 'boolean', default: false },
  },
});
const image = values.image;
const builtIn = !values.trips && !values.questions;
if (!builtIn && !(values.trips && values.questions)) throw new Error('pass both --trips and --questions, or neither');
const graph = values['no-graph'] ? undefined : (values.graph ?? (builtIn ? join(samples, 'graph.geojson') : undefined));

const work = join(root, 'dist/docker-smoke');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
chmodSync(work, 0o777);
// DEF-14: `ask` has no --trips, so the trips file sits next to the questions file.
copyFileSync(values.trips ?? join(samples, 'trips.jsonl'), join(work, 'trips.jsonl'));
copyFileSync(values.questions ?? join(samples, 'qa.jsonl'), join(work, 'qa.jsonl'));
if (graph) copyFileSync(graph, join(work, 'graph.geojson'));

const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 600_000 });
const limits = ['--rm', '--network', 'none', '--cpus', '4', '--memory', '8g'];

const cliPath = docker(['run', ...limits, '--entrypoint', 'cat', image, '/app/.cli-path']).trim();
const stub = cliPath.endsWith('safetrip-stub.mjs');
console.log(`image ${image}: CLI ${cliPath}${stub ? '  [STUB]' : ''}`);
if (stub && !values['allow-stub']) throw new Error('image contains the STUB CLI (pass --allow-stub for packaging tests)');
const size = docker(['image', 'inspect', '--format', '{{.Size}}', image]).trim();
console.log(`image size: ${size} bytes`);

const failures: string[] = [];
function run(command: 'assess' | 'ask', prefix: string[], inFlag: string, inFile: string, outFile: string, limitSec: number, useGraph = true) {
  const args = ['run', ...limits, '-v', `${work}:/work`, image, ...prefix, command, inFlag, inFile];
  if (graph && useGraph) args.push('--graph', 'graph.geojson');
  args.push('--out', outFile);
  const started = performance.now();
  docker(args);
  const seconds = (performance.now() - started) / 1000;
  const inputs = readFileSync(join(work, inFile), 'utf8').split(/\r?\n/u).filter((l) => l.trim() !== '');
  const outputs = readJsonl(readFileSync(join(work, outFile), 'utf8'));
  const idKey = command === 'assess' ? 'trip_id' : 'qid';
  failures.push(...checkOutputs(inputs, outputs, idKey).map((f) => `${command}: ${f}`));
  // ТЗ §7: whole batch wall time (container start included) divided by the number of records.
  const perRecord = seconds / Math.max(inputs.length, 1);
  console.log(`${command}: ${inputs.length} record(s), ${seconds.toFixed(2)} s total, ${perRecord.toFixed(2)} s/record (limit ${limitSec})`);
  if (perRecord > limitSec) failures.push(`${command}: ${perRecord.toFixed(2)} s/record exceeds ${limitSec} s`);
  return outputs;
}

const assess = run('assess', [], '--trips', 'trips.jsonl', 'assess.jsonl', 5);
const answers = run('ask', [], '--questions', 'qa.jsonl', 'answers.jsonl', 15);
// Documented alternative spelling: `docker run IMAGE safetrip assess ...`.
run('assess', ['safetrip'], '--trips', 'trips.jsonl', 'assess-prefixed.jsonl', 5);
run('assess', ['remiel'], '--trips', 'trips.jsonl', 'assess-alias.jsonl', 5);
if (builtIn && !stub && graph && !values.graph) {
  failures.push(...checkT001(assess, answers));
  run('assess', [], '--trips', 'trips.jsonl', 'assess-default-graph.jsonl', 5, false);
}

if (failures.length > 0) {
  console.error(`FAIL\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(stub ? 'PASS (packaging only: STUB CLI, results not checked)' : 'PASS');
