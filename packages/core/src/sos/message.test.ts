import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import { buildSos, transliterate } from './index.ts';

const checkinAt = '2026-11-28T18:00:00+05:00';

test('SOS asks for coordinates and preserves the entered check-in time', () => {
  for (const coordinates of [undefined, [51, 91] as [number, number]]) {
    const result = buildSos({ description: 'x', checkin_at: checkinAt, ...(coordinates && { coordinates }) });
    assert.deepEqual([result.status, result.text, result.length, result.checkin_at, result.missing, result.truncated],
      ['needs_coordinates', '', 0, checkinAt, ['coordinates'], []]);
  }
});

test('SOS includes only supplied values and transliterates Kazakh and Russian', () => {
  const result = buildSos({
    coordinates: [51.432, 43.25], people: 4, vehicle: 'Ақ Toyota', water_l: '10.5', description: 'Застряли — көмек',
  });
  assert.equal(result.status, 'prepared');
  assert.equal(result.text, 'SOS 43.25,51.432 P=4 CAR=Aq Toyota W=10.5L Zastryali - komek');
  assert.equal(result.length, result.text.length);
  assert.equal(result.status_label.ru, 'Подготовлено к отправке');
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.truncated, []);
  assert.deepEqual(buildSos({ coordinates: [51, 43], description: '' }).missing,
    ['people', 'vehicle', 'water_l', 'description']);
  assert.equal(transliterate('Қоңыр Шаңғы'), 'Qongyr SHangghy');
});

test('a long vehicle cannot push the incident out: both are shortened and reported (ТЗ §4.10, DEF-16)', () => {
  const coordinates: [number, number] = [51.4321234, 43.25123456789];
  // Coordinates are rounded to 5 decimals (about 1 m), never cut.
  const base = 'SOS 43.25123,51.43212 P=4';
  const result = buildSos({ coordinates, people: 4, water_l: '10.5', vehicle: 'V'.repeat(100), description: 'D'.repeat(300) });
  assert.equal(result.text, `${base} CAR=${'V'.repeat(24)} W=10.5L ${'D'.repeat(97)}`);
  assert.equal(result.text.length, 160);
  assert.deepEqual(result.truncated, ['vehicle', 'description']);

  // A short description is kept whole; the vehicle takes the rest of the room.
  const longer = buildSos({ coordinates, people: 4, water_l: '10.5', vehicle: 'V'.repeat(500), description: 'Stuck in sor' });
  assert.equal(longer.text, `${base} CAR=${'V'.repeat(109)} W=10.5L Stuck in sor`);
  assert.equal(longer.text.length, 160);
  assert.deepEqual(longer.truncated, ['vehicle']);

  // Without a description the vehicle may use all of it.
  const alone = buildSos({ coordinates, people: 4, water_l: '10.5', vehicle: 'V'.repeat(500), description: '' });
  assert.equal(alone.text.length, 160);
  assert.deepEqual(alone.missing, ['description']);
});

test('property: any SOS payload fits one 160-character ASCII SMS', () => {
  const unicode = fc.string({ unit: 'binary', maxLength: 350 });
  const latitude = fc.double({ min: -90, max: 90, noNaN: true });
  const longitude = fc.double({ min: -180, max: 180, noNaN: true });
  fc.assert(fc.property(latitude, longitude, unicode, unicode, fc.nat(), (lat, lon, vehicle, description, people) => {
    const result = buildSos({ coordinates: [lon, lat], vehicle, description, people,
      water_l: String(Math.floor(Math.abs(lat))) });
    assert.equal(result.status, 'prepared');
    assert.ok(result.text.length <= 160);
    assert.match(result.text, /^[ -~]+$/);
    const rounded = (value: number) => String(Number(value.toFixed(5)) + 0);
    assert.ok(result.text.startsWith(`SOS ${rounded(lat)},${rounded(lon)}`));
    // Every supplied part is in the message, at least its beginning.
    const incident = transliterate(description);
    if (incident) assert.ok(result.text.includes(incident.slice(0, 20).trimEnd()), result.text);
    const car = transliterate(vehicle);
    if (car) assert.ok(result.text.includes(` CAR=${car.slice(0, 20).trimEnd()}`), result.text);
    assert.ok(result.truncated.every(field => field === 'vehicle' || field === 'description'));
  }), { seed: 16004, numRuns: 300 });
});
