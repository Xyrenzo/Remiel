import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import { buildSos, transliterate } from './index.ts';

const checkinAt = '2026-11-28T18:00:00+05:00';

test('SOS asks for coordinates and preserves the entered check-in time', () => {
  for (const coordinates of [undefined, [51, 91] as [number, number]]) {
    const result = buildSos({ description: 'x', checkin_at: checkinAt, ...(coordinates && { coordinates }) });
    assert.deepEqual([result.status, result.text, result.length, result.checkin_at, result.missing],
      ['needs_coordinates', '', 0, checkinAt, ['coordinates']]);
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
  assert.deepEqual(buildSos({ coordinates: [51, 43], description: '' }).missing,
    ['people', 'vehicle', 'water_l', 'description']);
  assert.equal(transliterate('Қоңыр Шаңғы'), 'Qongyr SHangghy');
});

test('SOS shortens the description before the vehicle and preserves the coordinates', () => {
  const coordinates: [number, number] = [51.4321234, 43.25123456789];
  const vehicle = 'V'.repeat(100);
  const result = buildSos({ coordinates, people: 4, water_l: '10.5', vehicle, description: 'D'.repeat(300) });
  assert.ok(result.text.startsWith('SOS 43.25123456789,51.4321234 P=4 CAR=' + vehicle + ' W=10.5L'));
  assert.equal(result.text.length, 160);

  const longer = buildSos({ coordinates, people: 4, water_l: '10.5', vehicle: vehicle.repeat(5), description: 'D' });
  assert.match(longer.text, /^SOS 43\.25123456789,51\.4321234 P=4 CAR=V+ W=10\.5L$/);
  assert.equal(longer.text.length, 160);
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
    assert.ok(result.text.startsWith(`SOS ${lat},${lon}`));
  }), { seed: 16004, numRuns: 300 });
});
