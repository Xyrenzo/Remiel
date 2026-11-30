/**
 * Precomputes the BGE-M3 vectors of the kNN intent prototypes. Run after editing any prototype:
 *   node research/ai-eval/build-intent-vectors.ts [--models DIR]
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { BGE_M3 } from '@remiel/ai-runtime';
import { createNodeEmbedder } from '@remiel/ai-runtime/node';
import { packVector } from '../../packages/ai/src/dense-vector.ts';
import { intentPrototypes } from '../../packages/ai/src/intent.ts';

const { values } = parseArgs({ options: { models: { type: 'string' } } });
const models = values.models ?? process.env['REMIEL_MODELS_DIR'];
if (!models) throw new Error('Set REMIEL_MODELS_DIR or pass --models');
const embedder = createNodeEmbedder(BGE_M3, join(models, 'Xenova/bge-m3'), 4);
const texts = [...new Set(intentPrototypes().map(({ question }) => question))];
const vectors = await embedder.embed(texts, 'passage');
await embedder.dispose();
const out = resolve(import.meta.dirname, '../../packages/ai/src/intent-vectors.json');
// One entry per line keeps later regenerations reviewable.
const lines = texts.map((text, i) => `${JSON.stringify(text)}:${JSON.stringify(packVector(vectors[i]!))}`);
const body = `{"modelId":${JSON.stringify(BGE_M3.modelId)},"dimensions":${BGE_M3.dimensions},"vectors":{\n${lines.join(',\n')}\n}}\n`;
writeFileSync(out, body);
console.log(JSON.stringify({ path: out, prototypes: texts.length, bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex') }));
