import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_FEATURES } from '@remiel/contracts';
import { resolveCompetition, resolveFeatures } from './index.ts';

test('features: defaults ← file ← env; invalid and unknown → warnings', () => {
  const r = resolveFeatures({ 'ai.llm': true, 'bogus': 1 }, 'ai.llm=0,routing.backend=bmssp,psp=maybe');
  assert.equal(r.value['ai.llm'], false);
  assert.equal(r.value['routing.backend'], 'bmssp');
  assert.equal(r.value.psp, DEFAULT_FEATURES.psp);
  assert.deepEqual(r.warnings.map((w) => w.code).sort(), ['feature_invalid', 'feature_unknown']);
  assert.deepEqual(resolveFeatures(undefined).value, { ...DEFAULT_FEATURES });
});

test('competition: literal by default (ADR-005)', () => {
  assert.equal(resolveCompetition(undefined).value.missingPolicy, 'literal');
  assert.equal(resolveCompetition({ missingPolicy: 'kleene' }).value.missingPolicy, 'kleene');
  assert.equal(resolveCompetition({ missingPolicy: 'x' }).warnings.length, 1);
});
