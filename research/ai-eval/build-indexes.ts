import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildDenseIndex, buildIntentIndex } from '@remiel/ai';
import { BGE_M3, E5_SMALL } from '@remiel/ai-runtime';
import { createNodeEmbedder } from '@remiel/ai-runtime/node';
import { validateKb, type KbPlace } from '@remiel/contracts/kb';

const { values } = parseArgs({ options: {
  kb: { type: 'string', default: 'data/kb/places.jsonl' },
  models: { type: 'string' },
  out: { type: 'string', default: 'data/kb' },
  model: { type: 'string' },
} });
const models = values.models ?? process.env.REMIEL_MODELS_DIR;
if (!models) throw new Error('Set REMIEL_MODELS_DIR or pass --models');
const kb = await readFile(values.kb);
const places = kb.toString('utf8').split(/\r?\n/u).filter(line => line.trim()).map(line => JSON.parse(line) as KbPlace);
if (!places.length) throw new Error('Empty KB');
const problems = validateKb(places);
if (problems.length) throw new Error(problems.join('\n'));
const candidates = [
  { name: 'bge-m3', repository: 'Xenova/bge-m3', config: BGE_M3 },
  { name: 'e5-small', repository: 'Xenova/multilingual-e5-small', config: E5_SMALL },
];
const selected = candidates.filter(({ name }) => !values.model || name === values.model);
if (!selected.length) throw new Error('Expected --model bge-m3 or e5-small');
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
for (const { name, repository, config } of selected) {
  const start = performance.now();
  const embedder = createNodeEmbedder(config, join(models, repository), 4);
  try {
    const passages = await buildDenseIndex(places, embedder);
    const index = { ...passages, intents: await buildIntentIndex(embedder) };
    const target = resolve(values.out, `dense_index.${name}.json`);
    const data = Buffer.from(`${JSON.stringify(index)}\n`);
    const partial = `${target}.${process.pid}.partial`;
    await mkdir(dirname(target), { recursive: true });
    await writeFile(partial, data);
    await rename(partial, target);
    console.log(JSON.stringify({
      path: target, model_id: index.modelId, dimensions: index.dimensions, entries: index.entries.length, intents: index.intents.length,
      bytes: data.length, sha256: sha256(data), kb_sha256: sha256(kb), seconds: (performance.now() - start) / 1000,
    }));
  } finally {
    await embedder.dispose();
  }
}
