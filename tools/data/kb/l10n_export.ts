// usage: node tools/data/kb/l10n_export.ts — writes docs/l10n_review.csv from the app, CLI and data sources.
// Read-only for every source file. Review remarks live in tools/data/kb/l10n_notes.json (key → note).
import { readFileSync, writeFileSync } from 'node:fs';
import { calculationText, fieldText, missingText } from '../../../packages/ai/src/templates.ts';
import { summarize } from '../../../packages/core/src/i18n/summary.ts';

type L = { en: string; ru: string; kk: string };
const LANGS = ['en', 'ru', 'kk'] as const;
const read = (path: string) => readFileSync(path, 'utf8').replace(/^﻿/, '');
const rows: (L & { key: string })[] = [];
const add = (key: string, make: (lang: keyof L) => string) =>
  rows.push({ key, en: make('en'), ru: make('ru'), kk: make('kk') });

// 1. Mobile UI catalogues
const ui = Object.fromEntries(LANGS.map((l) => [l, JSON.parse(read(`apps/mobile/src/i18n/${l}.json`))])) as Record<keyof L, Record<string, string>>;
for (const key of new Set(LANGS.flatMap((l) => Object.keys(ui[l])))) {
  if (key !== '_status') add(`ui.${key}`, (l) => ui[l][key] ?? '');
}

// 2. Android native strings. `values` is Russian and also contains shared names.
const androidDirs = { ru: 'values', en: 'values-en', kk: 'values-kk' };
const android = (lang: keyof L) => {
  const xml = read(`apps/mobile/android/app/src/main/res/${androidDirs[lang]}/strings.xml`);
  const strings = xml.replace(/<!--[\s\S]*?-->/g, '');
  return new Map([...strings.matchAll(/<string\s+([^>]+)>([\s\S]*?)<\/string>/g)].map(([, attrs, value]) => {
    const name = attrs!.match(/(?:^|\s)name="([^"]+)"/)?.[1];
    if (!name) throw new Error(`Android string without a name in ${androidDirs[lang]}/strings.xml`);
    return [name, { value: value!, shared: /(?:^|\s)translatable="false"/.test(attrs!) }] as const;
  }));
};
const native = { ru: android('ru'), en: android('en'), kk: android('kk') };
for (const key of new Set([...native.ru.keys(), ...native.en.keys(), ...native.kk.keys()])) {
  const base = native.ru.get(key);
  add(`android.${key}`, (l) => base?.shared ? base.value : native[l].get(key)?.value ?? '');
}

// 3. Ask answer templates, rendered with placeholders / sample values
const missing = ['sunset_eta', 'nearest_fuel', 'nearest_medical', 'nearest_water', 'route_howto', 'trip_risk', 'rules', 'hours',
  'contacts', 'safety', 'description', 'price', 'access', 'coverage', 'permit', 'heritage', 'status', 'water', 'fuel', 'medical',
  'accommodation', 'food', 'weather', 'private_contacts', 'credentials', 'personal_data', 'road_conditions', 'rental', 'place', 'question', 'malformed'] as const;
for (const i of missing) add(`ask.missing.${i}`, (l) => missingText(l, i));
add('ask.field.inferred', (l) => fieldText(l, '{name}', '{text}', true));
const at = (hhmm: string) => `2026-11-30T${hhmm}:00+05:00`;
for (const [name, margin, arrival] of [['before', 25, '17:00'], ['after', -25, '17:50'], ['at', 0, '17:25']] as const) {
  add(`ask.calc.sunset_${name}`, (l) => calculationText(l, { intent: 'sunset_eta', arrival_at: at(arrival), sunset_at: at('17:25'), margin_min: margin } as never));
}
add('ask.calc.route', (l) => calculationText(l, { intent: 'route_howto', distance_km: '{distance_km}', drive_min: '{drive_min}', arrival_at: at('17:00') } as never));
for (const risk of ['green', 'yellow', 'red']) add(`ask.calc.risk_${risk}`, (l) => calculationText(l, { intent: 'trip_risk', risk } as never));
for (const intent of ['nearest_fuel', 'nearest_medical', 'nearest_water']) {
  add(`ask.calc.${intent}`, (l) => calculationText(l, { intent, distance_km: '{distance_km}' } as never, '{name}'));
}

// 4. Risk summary templates (@remiel/core/i18n)
const evidence: Record<string, string> = Object.fromEntries(['distance_km', 'available_range_km', 'drive_min', 'rain_72h_mm',
  'temp_c', 'water_l_per_person_day', 'drive', 'gust_m_s', 'cliff_distance_m'].map((k) => [k, `{${k}}`]));
Object.assign(evidence, { arrival_at: at('17:50'), sunset_at: at('17:25') });
const summary = (key: string, factors: unknown[], options: {
  level?: 'red' | 'green' | 'insufficient_data'; missing_fields?: string[];
  intervals?: object; provenance?: Record<string, { status: 'inferred' | 'unknown' }>; competition?: boolean;
} = {}) => {
  const { level = 'red', missing_fields = [], intervals = { known: false }, provenance, competition = false } = options;
  const edges = { known: true, value: provenance ? [{ provenance }] : [] };
  const out = summarize({ fuel: { intervals }, edges } as never,
    { factors, level, missing_fields } as never, [], competition);
  add(`summary.${key}`, (l) => out[`summary_${l}`]);
};
for (const code of ['fuel_gap', 'no_coverage_long', 'sor_wet', 'after_sunset', 'heat_water', 'single_vehicle_offroad',
  'vehicle_mismatch', 'long_drive', 'wind_dust', 'cliff_camp', 'permit_required', 'sacred_site_rules']) {
  summary(code, [{ code, segment: '{segment}', evidence }]);
}
summary('sacred_site_rules_with_citation', [{ code: 'sacred_site_rules', segment: '{segment}', evidence: { rules_citation: 'x' } }]);
const fuelGap = [{ code: 'fuel_gap', segment: '{segment}', evidence }];
const fromStart = { known: true, value: [{ start_reason: 'trip_start', end_reason: 'finish' }] };
summary('fuel_gap_from_start', fuelGap, { intervals: fromStart });
summary('fuel_gap_competition', fuelGap, { competition: true });
summary('fuel_gap_from_start_competition', fuelGap, { intervals: fromStart, competition: true });
for (const [code, attribute] of [['no_coverage_long', 'no_coverage'], ['sor_wet', 'sor'],
  ['single_vehicle_offroad', 'offroad'], ['vehicle_mismatch', 'requires_4wd'],
  ['wind_dust', 'open_terrain'], ['permit_required', 'restricted']] as const) {
  summary(`${code}_uncertain`, [{ code, segment: '{segment}', evidence: { ...evidence, [`${attribute}_status`]: 'unknown' } }]);
}
summary('road_conditions', [], { level: 'green', provenance: {
  surface: { status: 'inferred' }, no_coverage: { status: 'inferred' }, requires_4wd: { status: 'unknown' },
  sor: { status: 'unknown' }, restricted: { status: 'unknown' },
} });
summary('insufficient_with_fields', [], { level: 'insufficient_data', missing_fields: ['{fields}'] });
summary('insufficient', [], { level: 'insufficient_data' });
summary('no_factors', [], { level: 'green' });

// 5. Calculation record titles (citations opened in the app)
for (const [file, prefix] of [['packages/core/src/calc/index.ts', 'calc.title'], ['apps/cli/src/ask.ts', 'calc.cli_title']] as const) {
  let n = 0;
  for (const m of read(file).matchAll(/\{ ru: '([^']+)', kk: '([^']+)', en: '([^']+)' \}/g)) {
    add(`${prefix}.${++n}`, (l) => ({ ru: m[1]!, kk: m[2]!, en: m[3]! })[l]);
  }
}

// 6. Mitigations catalogue
const csvLine = (line: string) => [...line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)]
  .map((m) => m[1]!.replace(/^"|"$/g, '').replaceAll('""', '"'));
const [head, ...body] = read('data/mitigations.csv').trim().split(/\r?\n/).map(csvLine);
for (const cells of body) {
  const get = (name: string) => cells[head!.indexOf(name)]!;
  add(`mitigation.${get('code')}`, (l) => get(`text_${l}`));
}

const notes = JSON.parse(read('tools/data/kb/l10n_notes.json')) as Record<string, string>;
const unknown = Object.keys(notes).filter((key) => !rows.some((r) => r.key === key));
if (unknown.length) throw new Error(`notes for unknown keys: ${unknown.join(', ')}`);
const quote = (v: string) => `"${v.replaceAll('"', '""')}"`;
const lines = ['key,en,ru,kk,status,notes', ...rows.map((r) =>
  [r.key, r.en, r.ru, r.kk, 'machine_translated', notes[r.key] ?? ''].map(quote).join(','))];
writeFileSync('docs/l10n_review.csv', `﻿${lines.join('\n')}\n`);
const groups: Record<string, number> = {};
for (const r of rows) groups[r.key.split('.')[0]!] = (groups[r.key.split('.')[0]!] ?? 0) + 1;
console.log(rows.length, 'rows', JSON.stringify(groups), '| notes', Object.keys(notes).length,
  '| rows with an empty language', rows.filter((r) => !r.en || !r.ru || !r.kk).length);
