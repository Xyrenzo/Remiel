import { FACTOR_CODES } from '../risk/types.ts';
import type { FactorCode } from '../risk/types.ts';

export type Language = 'kk' | 'ru' | 'en';
export type ReviewStatus = 'machine_translated' | 'needs_review' | 'human_reviewed';
export type Parameter = 'minutes' | 'liters' | 'fuel_fraction' | 'vehicles' | 'route_id';
export type Condition = 'always' | 'departure' | 'after_refuel';

export interface MitigationDefinition {
  code: string;
  factor: FactorCode;
  condition: Condition;
  parameter?: Parameter;
  text: Record<Language, string>;
  status: Record<Language, ReviewStatus>;
}

const fields = 'code,factor,condition,parameter,text_kk,text_ru,text_en,status_kk,status_ru,status_en';
const parameters = new Set<string>(['minutes', 'liters', 'fuel_fraction', 'vehicles', 'route_id']);

function cells(line: string): string[] {
  const matches = [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^",]*))(?=,|$)/g)];
  if (matches.map(match => match[0]).join('') !== line) throw new Error('Invalid mitigation CSV quoting');
  return matches.map(match => match[1]?.replaceAll('""', '"') ?? match[2] ?? '');
}

function status(value: string | undefined): ReviewStatus {
  if (value === 'machine_translated' || value === 'needs_review' || value === 'human_reviewed') return value;
  throw new Error('Invalid mitigation translation status');
}

/** Parses the repository catalogue supplied by an offline bundle or the CLI. */
export function parseMitigationsCsv(source: string): MitigationDefinition[] {
  const [header, ...rows] = source.replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/);
  if (header !== fields) throw new Error('Unexpected mitigation CSV header');
  const codes = new Set<string>();
  const catalogue = rows.filter(line => line.trim()).map(line => {
    const row = cells(line);
    const [code, factor, condition, parameter, kk, ru, en, kkStatus, ruStatus, enStatus] = row;
    if (row.length !== 10 || !code || !FACTOR_CODES.includes(factor as FactorCode) ||
        (condition !== 'always' && condition !== 'departure' && condition !== 'after_refuel') ||
        (condition !== 'always' && factor !== 'fuel_gap') ||
        (parameter && !parameters.has(parameter)) || !kk || !ru || !en || codes.has(code)) {
      throw new Error(`Invalid or duplicate mitigation CSV row: ${code ?? '(empty)'}`);
    }
    codes.add(code);
    return {
      code,
      factor: factor as FactorCode,
      condition: condition as Condition,
      ...(parameter && { parameter: parameter as Parameter }),
      text: { kk, ru, en },
      status: { kk: status(kkStatus), ru: status(ruStatus), en: status(enStatus) },
    };
  });
  for (const factor of FACTOR_CODES) {
    const conditions = catalogue.filter(entry => entry.factor === factor).map(entry => entry.condition);
    if (!conditions.includes('always') &&
        !(conditions.includes('departure') && conditions.includes('after_refuel'))) {
      throw new Error(`No mitigation for every case of ${factor}`);
    }
  }
  return catalogue;
}
