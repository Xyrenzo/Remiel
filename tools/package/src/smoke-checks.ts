type Row = Record<string, unknown>;

export function readJsonl(text: string): Row[] {
  return text.split(/\r?\n/u).filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as Row);
}

/** ТЗ §5: exactly one output per input ID. Unparseable input lines still need one output each. */
export function checkOutputs(inputLines: string[], outputs: Row[], idKey: string): string[] {
  const errors: string[] = [];
  if (outputs.length !== inputLines.length) errors.push(`${inputLines.length} inputs but ${outputs.length} outputs`);
  const seen = new Map<unknown, number>();
  for (const row of outputs) seen.set(row[idKey], (seen.get(row[idKey]) ?? 0) + 1);
  for (const line of inputLines) {
    let id: unknown;
    try { id = (JSON.parse(line) as Row)[idKey]; } catch { continue; }
    if (id !== undefined && !seen.has(id)) errors.push(`no output for ${idKey}=${String(id)}`);
  }
  return errors;
}

/** The ТЗ §5.1 control example: values that must match; free text is not compared here (CORE/QA tests do). */
export function checkT001(assess: Row[], answers: Row[]): string[] {
  const errors: string[] = [];
  const trip = assess.find((r) => r['trip_id'] === 'T-001');
  const codes = (v: unknown) => (Array.isArray(v) ? (v as Row[]).map((x) => x['code']) : []);
  if (trip?.['risk'] !== 'red') errors.push(`T-001: risk ${String(trip?.['risk'])}, expected red`);
  if (codes(trip?.['factors']).join() !== 'fuel_gap') errors.push(`T-001: factors [${codes(trip?.['factors']).join()}], expected [fuel_gap]`);
  if (!codes(trip?.['mitigations']).includes('fuel_at_start')) errors.push('T-001: mitigation fuel_at_start missing');
  const answer = answers.find((r) => r['qid'] === 'Q-001');
  const citations = Array.isArray(answer?.['citations']) ? (answer['citations'] as unknown[]) : [];
  if (answer?.['abstained'] !== false) errors.push('Q-001: expected abstained=false');
  if (!citations.includes('calc:T-001#route')) errors.push('Q-001: citation calc:T-001#route missing');
  return errors;
}
