import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatHm, formatIso, parseIso, strictlyInside, makeOrigin, offsetNs, instantAt } from './index.ts';

test('parseIso: +05:00, Z, no offset (assumed +05:00), invalid dates', () => {
  const a = parseIso('2026-11-28T14:00:00+05:00')!;
  assert.equal(a.epoch_ms, Date.UTC(2026, 10, 28, 9));
  assert.equal(parseIso('2026-11-28T09:00:00Z')!.epoch_ms, a.epoch_ms);
  const b = parseIso('2026-11-28T14:00')!;
  assert.equal(b.epoch_ms, a.epoch_ms);
  assert.equal(b.assumed_offset, true);
  assert.equal(parseIso('2026-02-31T10:00:00+05:00'), null);
  assert.equal(parseIso('tomorrow'), null);
  assert.equal(parseIso(null), null);
});

test('formatIso / formatHm in UTC+5', () => {
  assert.equal(formatIso(Date.UTC(2026, 10, 28, 19, 30)), '2026-11-29T00:30:00+05:00');
  assert.equal(formatHm(Date.UTC(2026, 10, 28, 11, 0, 30)), '16:01');
});

test('ТЗ R-TM-05: strict night window (17:00, 08:00)', () => {
  const o = makeOrigin(parseIso('2026-11-28T14:00:00+05:00')!);
  const at = (s: string) => offsetNs(o, parseIso(s)!);
  const w = { node: 'C', sunset: instantAt(o, at('2026-11-28T17:00:00+05:00')), next_sunrise: instantAt(o, at('2026-11-29T08:00:00+05:00')), source: 'input' as const };
  assert.equal(strictlyInside(at('2026-11-29T00:30:00+05:00'), w), true);
  assert.equal(strictlyInside(at('2026-11-28T17:00:00+05:00'), w), false);
  assert.equal(strictlyInside(at('2026-11-29T08:00:00+05:00'), w), false);
});
