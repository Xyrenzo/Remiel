// Matching rules shared by the acceptance suite. The factor key follows ТЗ §10:
// (trip_id, code, segment-or-point id, day).
export const FACTOR_CODES = [
  'fuel_gap', 'no_coverage_long', 'sor_wet', 'after_sunset', 'heat_water', 'single_vehicle_offroad',
  'vehicle_mismatch', 'long_drive', 'wind_dust', 'cliff_camp', 'permit_required', 'sacred_site_rules',
] as const;
export const RISKS = ['red', 'yellow', 'green', 'insufficient_data'] as const;

export type Row = Record<string, any>;

export function locationOf(factor: Row): string {
  return String(factor['segment'] ?? factor['point'] ?? factor['location'] ?? factor['node'] ?? factor['edge']);
}

export const factorKey = (factor: Row): string => `${factor['code']}@${locationOf(factor)}#${factor['day']}`;
export const keyOf = (k: [string, string, number]): string => `${k[0]}@${k[1]}#${k[2]}`;

/** Human readable mismatches; empty means the row satisfies the expectation. */
export function checkAssess(row: Row | undefined, want: Row): string[] {
  if (!row) return [`no output row for ${want['trip_id']}`];
  const problems: string[] = [];
  if (row['risk'] !== want['risk']) problems.push(`risk ${row['risk']} != ${want['risk']}`);
  const keys: string[] = ((row['factors'] ?? []) as Row[]).map(factorKey).sort();
  if (want['factors']) {
    const expected = (want['factors'] as [string, string, number][]).map(keyOf).sort();
    if (JSON.stringify(keys) !== JSON.stringify(expected)) {
      problems.push(`factors [${keys.join(', ')}] != [${expected.join(', ')}]`);
    }
  }
  for (const k of (want['factors_include'] ?? []) as [string, string, number][]) {
    if (!keys.includes(keyOf(k))) problems.push(`missing proven factor ${keyOf(k)}`);
  }
  const missing = ((row['missing_fields'] ?? []) as unknown[]).map((m) =>
    typeof m === 'string' ? m : JSON.stringify(m));
  if (Array.isArray(want['missing_fields']) && want['missing_fields'].length === 0 && missing.length > 0) {
    problems.push(`unexpected missing_fields ${missing.join(', ')}`);
  }
  for (const token of (want['missing_fields_include'] ?? []) as string[]) {
    if (!token.split('|').some((alt) => missing.some((m) => m.includes(alt)))) {
      problems.push(`missing_fields [${missing.join(', ')}] does not name ${token}`);
    }
  }
  for (const seg of (want['segments'] ?? []) as Row[]) {
    const got = ((row['segments'] ?? []) as Row[]).find((s) => s['id'] === seg['id']);
    if (!got) problems.push(`no segment ${seg['id']}`);
    else if (got['distance_km'] !== seg['distance_km'] || got['drive_min'] !== seg['drive_min']) {
      problems.push(`segment ${seg['id']} ${got['distance_km']} km / ${got['drive_min']} min != ` +
        `${seg['distance_km']} / ${seg['drive_min']}`);
    }
  }
  for (const code of (want['mitigations_include'] ?? []) as string[]) {
    if (!((row['mitigations'] ?? []) as Row[]).some((m) => m['code'] === code)) {
      problems.push(`mitigation ${code} absent`);
    }
  }
  for (const ev of (want['evidence'] ?? []) as Row[]) {
    const factor = ((row['factors'] ?? []) as Row[]).find(
      (f) => factorKey(f) === keyOf([ev['code'], ev['location'], ev['day']]));
    for (const [name, value] of Object.entries(ev['values'] as Row)) {
      if (factor && factor['evidence']?.[name] !== value) {
        problems.push(`evidence ${ev['code']}.${name}=${factor['evidence']?.[name]} != ${value}`);
      }
    }
  }
  return problems;
}

/** Script-level language check (kk / ru / en); place names may be foreign (ТЗ §4.8). */
export function looksLike(lang: string, text: string): boolean {
  const cyrillic = (text.match(/[Ѐ-ӿ]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  const kazakh = (text.match(/[әғқңөұүһі]/gi) ?? []).length;
  if (lang === 'en') return latin > cyrillic;
  if (lang === 'kk') return cyrillic > latin && kazakh > 0;
  return cyrillic > latin && kazakh / cyrillic < 0.03;
}

export function checkAsk(row: Row | undefined, want: Row): string[] {
  if (!row) return [`no output row for ${want['qid']}`];
  const problems: string[] = [];
  const answer = typeof row['answer'] === 'string' ? (row['answer'] as string) : '';
  if (answer.trim() === '') problems.push('empty answer');
  if (row['abstained'] !== want['abstained']) {
    problems.push(`abstained ${row['abstained']} != ${want['abstained']}: ${answer}`);
  }
  if (answer && !looksLike(want['lang'], answer)) {
    problems.push(`answer does not look like ${want['lang']}: ${answer}`);
  }
  const citations = (row['citations'] ?? []) as string[];
  for (const c of (want['citations_include'] ?? []) as string[]) {
    if (!citations.includes(c)) problems.push(`citation ${c} absent (got ${citations.join(', ')})`);
  }
  for (const part of (want['answer_contains'] ?? []) as string[]) {
    if (!answer.includes(part)) problems.push(`answer lacks "${part}": ${answer}`);
  }
  return problems;
}
