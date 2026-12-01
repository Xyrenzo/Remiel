// Which KB fields answer a practical question, and the guards that keep a field from answering a
// different question that merely names the same place. A field is chosen by what is asked, never by
// retrieval: every one of these answers needs a place the user named (or stands at), or a general record.
import type { AiIntent, AiIntentResult, AiLanguage } from '@remiel/contracts/ai-runtime';
import { stemVariants, tokens } from './normalize.ts';
import type { AskKbPlace } from './types.ts';

/** Records that answer questions about no particular place. */
export const EMERGENCY_RECORD = 'kz-emergency-numbers';
export const STEPPE_RECORD = 'mangystau-steppe-safety';
/** General rules of conduct in a mosque (muftyat.kz), held by the record of the region's rock-mosque series. */
export const MOSQUES_RECORD = 'rock-mosques-unesco-series';

// Whole words only: `\b` does not work for Cyrillic.
const words = (pattern: string) => new RegExp(`(?<!\\p{L})(?:${pattern})(?!\\p{L})`, 'iu');

const emergencyCue = words(String.raw`мчс|тжд|112|скор(?:ой|ая|ую)(?:\s+помощ\p{L}*)?|полици\p{L}*|пожарн\p{L}*|спасател\p{L}*|` +
  String.raw`экстренн\p{L}*|ambulance|police|firefighters|fire\s+(?:service|brigade|department)|rescue(?:rs)?|emergency|` +
  String.raw`құтқарушы\p{L}*|полиция\p{L}*|жедел\s+(?:жәрдем|қызмет|нөмір)\p{L}*|өрт\s+сөндір\p{L}*`);
const steppeCue = words(String.raw`степ(?:ь|и|ью|ной|ную|ные)|пустын(?:я|е|ю|и|ей)|бездорожь\p{L}*|steppe|desert|off[\s-]?road|` +
  String.raw`дала(?:ға|да|дан|сы|сында|сына)?|шөл(?:ге|де|ді|дала\p{L}*)?`);
/** "How do I behave in an underground mosque?" names a kind of place, not one of them. */
const mosqueCue = words(String.raw`мечет\p{L}*|мешіт\p{L}*|mosques?|святын\p{L}*|shrines?|киелі\s+(?:жер|орын)\p{L}*`);
/** Trip preparation and breakdowns: general advice, not a statement about any place. */
const preparationCue = /что\s+(?:взять|брать)\s+с\s+собой|сломал\p{L}*\s+машин|машин\p{L}*\s+сломал|what\s+(?:should\s+(?:i|we)\s+)?(?:take|pack|bring)|car\s+(?:breaks?|broke)\s+down|өзіммен\s+не\s+алу|көлі\p{L}*\s+бұзыл/iu;
// Anything priced, hired or private is not something general advice answers.
const notGeneral = words(String.raw`сколько\s+сто\p{L}*|цен\p{L}*|стоимост\p{L}*|how\s+much|cost\p{L}*|price|қанша\s+тұр\p{L}*|баға\p{L}*|` +
  String.raw`прокат\p{L}*|аренд\p{L}*|rent\p{L}*|жалға|эвакуатор\p{L}*|tow\s+truck|погод\p{L}*|weather|ауа\s+райы`);

export type GeneralAnswer = { placeId: string; intent: AiIntent };

/**
 * A question that names no place but asks for emergency numbers or general steppe-travel advice.
 * `named` is true when the user wrote a place name; the traveller's position does not count.
 */
export function generalAnswer(text: string, intents: readonly AiIntentResult[], named: boolean): GeneralAnswer | undefined {
  if (named || notGeneral.test(text)) return undefined;
  const has = (...wanted: AiIntent[]) => intents.some(({ intent }) => wanted.includes(intent));
  if (has('contacts') && emergencyCue.test(text)) return { placeId: EMERGENCY_RECORD, intent: 'contacts' };
  if (has('rules') && mosqueCue.test(text)) return { placeId: MOSQUES_RECORD, intent: 'rules' };
  if (has('safety', 'rules', 'description') && (preparationCue.test(text) || (has('safety') && steppeCue.test(text)))) {
    return { placeId: STEPPE_RECORD, intent: 'safety' };
  }
  return undefined;
}

/** Rules asked as official or confirmed ones are answered only by the site's own `rules` field. */
const officialCue = /official|verified|confirmed|published|entry\s+rules|официальн|подтвержд|опубликован|ресми|расталған|жарияланған/iu;
const heightQuestion = /глуб|уровн\p{L}*\s+моря|sea[\s-]+level|deep|depth|терең|теңіз\s+деңгей/iu;
const statedHeight = /\d\s*(?:m|metres|meters)\s+(?:below|above)\s+sea\s+level/iu;
/** "Is there ... near": a question about the surroundings of a landmark rather than about what it sells. */
const aroundCue = /near|close\s+to|around|is\s+there|where|nearby|рядом|около|возле|поблиз|недалеко|есть\s+ли|где|маң|жанында|жақын|қайда/iu;
const lodgingLive = /free\s+rooms?|rooms?\s+(?:free|available)|vacan|available\s+rooms?|свободн|бос\s+(?:бөлме|орын|нөмір)|сто(?:ит|ят|имост)|цен[аыу]|how\s+much|price|қанша/iu;
// A signal question is about reaching the network, not about a SIM, a tariff or a password.
const notSignal = /(?<!\p{L})(?:sim|esim|сим\p{L}*|тариф\p{L}*|tariff|plan|free|бесплатн\p{L}*|тегін|wi-?fi|вай-?фай|password|пароль|speed|скорост\p{L}*|month|месяц\p{L}*|айға)(?!\p{L})/iu;

// The `price` field holds what a visit costs. A question about the price of anything else (a drone, a camel
// ride, a tow truck, a litre of petrol) must stay unanswered, so every remaining word has to be visit wording.
const priceVocabulary = (
  'a an the is are it its of to at in into for on there here this that what how much do does i we you our my me us ' +
  'cost* price* pric* fee* entry entrance enter entering visit* ticket* admission pay paid paying free charge* need ' +
  'have must get go going camp camping tent car cars vehicle* passenger photo* per person day days tourist* official ' +
  'сколько стоит стоят стоимост* цена цены цену ценой платн* плат* бесплатн* почем почём вход* въезд* заезд* посещени* ' +
  'посети* билет* тариф* за на в во к у до по с туда там тут здесь ли это эт* нужно надо есть какой какая какие какова ' +
  'мне нам мы я его ее их палатк* кемпинг* машин* легков* автомобил* фото* съемк* съёмк* человек* сутк* день турист* ' +
  'кіру кіруге кірудің бару баруға барудың келу қанша тұрады тұратын тұр бағасы баға ақысы ақылы ақы тегін төлеу ' +
  'төлем* төлейді төлеу керек билет* көлік* машина* шатыр* үшін ма ме ба бе па пе қандай теңге бола болады осы сол ' +
  'жер орын адам* тәулік* күн'
).split(' ');
const exactPrice = new Set(priceVocabulary.filter(word => !word.endsWith('*')).flatMap(word => tokens(word).map(t => t.key)));
const prefixPrice = priceVocabulary.filter(word => word.endsWith('*')).map(word => tokens(word)[0]!.key);

export function asksVisitPrice(rest: string): boolean {
  return tokens(rest).every(({ key }) => !key || [...stemVariants(key)].some(value => exactPrice.has(value)) ||
    prefixPrice.some(prefix => key.startsWith(prefix)));
}

export interface FieldPlan {
  /** Fields to cite, all that exist, in this order. Empty means the question must stay unanswered. */
  readonly fields: readonly string[];
  /** The answer comes with the statement that this field is still missing for the place. */
  readonly alsoMissing?: AiIntent;
}

const SURROUNDINGS: Partial<Record<AiIntent, string>> = {
  water: 'nearby_water', fuel: 'nearby_fuel', medical: 'nearby_medical',
};
export const NEARBY_OF_CALC: Partial<Record<AiIntent, string>> = {
  nearest_water: 'nearby_water', nearest_fuel: 'nearby_fuel', nearest_medical: 'nearby_medical',
};

/**
 * The KB fields that answer `intent` about `place`. `rest` is the clause with the place name blanked out.
 */
export function planFields(
  intent: AiIntent, place: AskKbPlace, clause: string, rest: string, lang: AiLanguage,
): FieldPlan {
  const has = (field: string) => Boolean(place.fields[field]?.text[lang]);
  if (intent === 'access') return { fields: [...['access', 'road'].filter(has)] };
  if (intent === 'accommodation') {
    return { fields: lodgingLive.test(clause) ? [] : ['accommodation', 'nearby_lodging'].filter(has) };
  }
  if (intent === 'price') return { fields: asksVisitPrice(rest) && has('price') ? ['price'] : [] };
  if (intent === 'coverage') return { fields: notSignal.test(clause) || !has('coverage') ? [] : ['coverage'] };
  if (intent === 'elevation') {
    const described = statedHeight.test(place.fields['description']?.text.en ?? '');
    if (described && (heightQuestion.test(clause) || !has('elevation'))) return { fields: ['description'] };
    return { fields: has('elevation') ? ['elevation'] : [] };
  }
  if (intent === 'rules' && has('rules')) {
    // General rules published for every mosque are not this site's official rules (ТЗ §6.1).
    if (officialCue.test(clause) && place.fields['rules']?.scope === 'general') return { fields: [] };
    // Site customs from another source are offered next to the rules, labelled as their source says.
    const rulesSources = new Set(place.fields['rules']?.source_ids ?? []);
    const customs = has('etiquette') && (place.fields['etiquette']?.source_ids ?? []).some(id => !rulesSources.has(id));
    return { fields: customs ? ['rules', 'etiquette'] : ['rules'] };
  }
  if (intent === 'rules' && !has('rules')) {
    // General or unofficial etiquette is offered only as that, and says that the site's rules are missing.
    return officialCue.test(clause) || !has('etiquette') ? { fields: ['rules'] } :
      { fields: ['etiquette'], alsoMissing: 'rules' };
  }
  const around = SURROUNDINGS[intent];
  if (around) {
    // What the place itself has comes first; its surroundings answer only a question about them.
    const own = has(intent) ? [intent] : [];
    const near = has(around) && (intent === 'water' ? aroundCue.test(clause) || !own.length : aroundCue.test(clause));
    const fields = [...own, ...(near && (!own.length || intent === 'water') ? [around] : [])];
    return { fields: fields.length ? fields : [intent] };
  }
  return { fields: [intent] };
}

/** Fields the pipeline derived from the project's own data; their text says what is not confirmed. */
export const DERIVED_FIELDS: ReadonlySet<string> = new Set([
  'elevation', 'road', 'coverage', 'nearby_lodging', 'nearby_fuel', 'nearby_water', 'nearby_medical',
]);

/** "Near me" asks about the traveller's position even when a place is named in the same sentence. */
export const nearMeCue = /near\s+me|closest\s+to\s+me|from\s+(?:here|my\s+position)|рядом\s+со\s+мной|от\s+меня|отсюда|менің\s+маңым|осы\s+жерден/iu;

/** "Is it safe to drive to Bozzhyra alone": a question about the trip there, not about a hazard of the site. */
export const tripSafetyCue = words(String.raw`drive|driving|go|going|get\s+there|travel\p{L}*|trip|alone|on\s+my\s+own|one\s+(?:car|vehicle)|` +
  String.raw`ехать|поехать|доехать|ехать|добира\p{L}*|поездк\p{L}*|в\s+одиночку|одн(?:ой|у|а)\s+машин\p{L}*|на\s+одной|` +
  String.raw`бару\p{L}*|барамыз|барсақ|жүру\p{L}*|сапар\p{L}*|жалғыз|бір\s+(?:көлік|машина)\p{L}*`);
/** Fields that describe the way to a place and its signal, for a trip-safety question about it. */
export const TRIP_SAFETY_FIELDS: readonly string[] = ['road', 'coverage'];
