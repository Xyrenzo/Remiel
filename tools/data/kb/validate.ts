// usage: node tools/data/kb/validate.ts [data/kb/places.jsonl] — kb.ts contract check + summary.
import { readFileSync } from 'node:fs';
import { validateKb, type KbPlace } from '../../../packages/contracts/src/kb.ts';

const path = process.argv[2] ?? 'data/kb/places.jsonl';
const places = readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as KbPlace);
const errors = validateKb(places);
const count = (test: (p: KbPlace) => unknown) => places.filter(test).length;
console.log(`${places.length} records, ${count((p) => p.flags.key_place)} key places, ` +
  `${count((p) => p.flags.sacred)} sacred (${count((p) => p.flags.sacred && p.fields.rules)} with rules), ` +
  `${count((p) => p.graph.node_id)} graph-linked, errors: ${errors.length}`);
if (errors.length) {
  console.log(errors.slice(0, 30).join('\n'));
  process.exit(1);
}
