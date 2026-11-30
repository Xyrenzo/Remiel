import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatHm } from '../time/index.ts';
import { nightWindowsAround, sunTimes } from './index.ts';

test('NOAA: Aktau 28.11.2026 sunrise ≈ 08:45, sunset ≈ 18:00 UTC+5 (QA oracle sanity)', () => {
  const t = sunTimes([51.17, 43.65], 2026, 11, 28);
  const near = (ms: number, hm: string) => {
    const [h, m] = formatHm(ms).split(':').map(Number);
    const [H, M] = hm.split(':').map(Number);
    assert.ok(Math.abs(h! * 60 + m! - (H! * 60 + M!)) <= 3, `${formatHm(ms)} vs ${hm}`);
  };
  near(t.sunrise!, '08:45');
  near(t.sunset!, '18:00');
});

test('nightWindowsAround returns previous and current night, sunset < next sunrise', () => {
  const ws = nightWindowsAround([51.17, 43.65], Date.UTC(2026, 10, 28, 12));
  assert.equal(ws.length, 2);
  for (const w of ws) assert.ok(w.sunset < w.next_sunrise);
  assert.ok(ws[0]!.next_sunrise < ws[1]!.sunset);
});
