import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { counterfactuals } from '../counterfactual/index.ts';
import { assess } from '../risk/assess.ts';
import { edge, NKM, t001, trip, weather } from '../risk/fixtures.ts';
import { FACTOR_CODES } from '../risk/types.ts';
import { buildMitigations, competitionMitigations, parseMitigationsCsv } from './index.ts';

const csv = readFileSync(new URL('../../../../data/mitigations.csv', import.meta.url), 'utf8');
const catalogue = parseMitigationsCsv(csv);

test('the CSV catalogue covers all twelve codes and marks machine translations', () => {
  assert.deepEqual(new Set(catalogue.map(entry => entry.factor)), new Set(FACTOR_CODES));
  assert.ok(catalogue.every(entry => entry.status.kk === 'machine_translated' && entry.status.en === 'machine_translated'));
  assert.ok(catalogue.find(entry => entry.code === 'depart_earlier')?.text.ru.includes(','));
  assert.throws(() => parseMitigationsCsv(csv.replace(/^fuel_at_start,.*\r?\n/m, '')), /fuel_gap/);
});

test('a measure appears once per location for the whole trip', () => {
  const wet = (id: string, day: number) =>
    edge({ id, day, flags: { sor: true }, weather: { ...weather, rain_72h_mm: 6 } });
  const input = trip({ edges: [wet('S', 1), wet('S', 2), wet('T', 2)], driveNs: [0, 0] });
  const measures = buildMitigations(input, assess(input).factors, catalogue);
  assert.deepEqual(measures.map(measure => [measure.definition.code, measure.location]),
    [['avoid_wet_sor', 'S'], ['avoid_wet_sor', 'T']]);
});

test('a verified parameter appears internally and the competition measure shape is preserved', () => {
  const input = t001();
  const { verifiedChanges } = counterfactuals({ baseline: input, evaluateTrip: change => t001(change.fuelFraction) });
  const measures = buildMitigations(input, assess(input).factors, catalogue, verifiedChanges);
  assert.deepEqual(measures[0]?.parameter, { name: 'fuel_fraction', value: 0.5625 });
  assert.deepEqual(competitionMitigations(measures), [{ code: 'fuel_at_start' }]);
});

test('a fuel gap after refuelling gets the en-route measure', () => {
  const input = trip({
    intervals: [
      { id: 'A-B', day: 1, nkm: 80 * NKM },
      { id: 'B-C', day: 2, nkm: 161 * NKM, atStart: false },
    ],
  });
  const measures = buildMitigations(input, assess(input).factors, catalogue);
  assert.deepEqual(measures.map(measure => [measure.definition.code, measure.location]),
    [['refuel_on_route', 'B-C']]);
});
