import { answerAll, parseJsonl } from '../../apps/cli/src/index.ts';
import { DEFAULT_FEATURES } from '@remiel/contracts';
import type { AskCalculator, CalcPart } from '@remiel/ai';

type CoreInput = Omit<Parameters<typeof answerAll>[0], 'questions' | 'features' | 'root'>;
export type Sidecar = { ref: `calc:${string}#${string}`; values: Readonly<Record<string, unknown>>; part?: string };
const prompts = {
  sunset_eta: 'Will I arrive before sunset?',
  route_howto: 'How long to drive?',
  trip_risk: 'What is the trip risk?',
  nearest_fuel: 'Where is the nearest fuel?',
  nearest_medical: 'Where is the nearest hospital?',
  nearest_water: 'Where is the nearest water?',
} as const;

function factsFor(intent: CalcPart['intent'], v: Record<string, unknown>): CalcPart | null {
  if (intent === 'sunset_eta' && typeof v.arrival_at === 'string' &&
      typeof v.sunset_at === 'string' && typeof v.margin_min === 'number') {
    return { intent, arrival_at: v.arrival_at, sunset_at: v.sunset_at, margin_min: v.margin_min };
  }
  if (intent === 'route_howto' && typeof v.distance_km === 'number' && typeof v.drive_min === 'number') {
    return { intent, distance_km: v.distance_km, drive_min: v.drive_min,
      ...(typeof v.arrival_at === 'string' ? { arrival_at: v.arrival_at } : {}) };
  }
  if (intent === 'trip_risk' && (v.risk === 'green' || v.risk === 'yellow' || v.risk === 'red')) {
    return { intent, risk: v.risk };
  }
  if ((intent === 'nearest_fuel' || intent === 'nearest_medical' || intent === 'nearest_water') &&
      typeof v.place_id === 'string' && typeof v.distance_km === 'number') {
    return { intent, place_id: v.place_id, distance_km: v.distance_km };
  }
  return null;
}

/** Use the existing headless CORE entry point for each predicted calculation intent. */
export function coreCalculator(input: CoreInput, sidecars: Map<string, Sidecar>): AskCalculator {
  return async ({ intent, question, targetPlace }) => {
    const context = { ...question.context };
    if (targetPlace?.graph?.node_id) context.target = targetPlace.graph.node_id;
    const rows = parseJsonl(JSON.stringify({ ...question, question: prompts[intent], lang: 'en', context }));
    const { calc } = await answerAll({ ...input, questions: rows, features: DEFAULT_FEATURES, root: '' });
    const part = intent === 'trip_risk' ? 'risk' : intent === 'route_howto' || intent === 'sunset_eta' ? 'route' : intent;
    const raw = calc.find(row => row.part === part) as Sidecar | undefined;
    if (!raw) return null;
    const facts = factsFor(intent, raw.values);
    if (!facts) return null;
    const previous = sidecars.get(raw.ref);
    const suffix = previous && JSON.stringify(previous.values) !== JSON.stringify(raw.values) ? `:${question.qid}` : '';
    const ref = `${raw.ref}${suffix}` as const;
    const record = { ...raw, ref, part: `${part}${suffix}` };
    return { citation: ref, facts, record };
  };
}
