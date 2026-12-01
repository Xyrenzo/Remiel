import type { AiEntityMatch } from '@remiel/contracts/ai-runtime';
import type { AskKbPlace, AskLocation } from './types.ts';
import { stem, stemVariants, tokens } from './normalize.ts';
import { editDistance } from './fuzzy.ts';
import { buildSoundLinker } from './sound-link.ts';
import type { SoundHit, SoundWord } from './sound-link.ts';

type Alias = { exact: string; root: string; placeId: string; needs?: RegExp };
type Span = readonly [number, number];
/**
 * `parts` holds the offsets of the matched words when a name was found with other words between them.
 * `sound` marks a `fuzzy` match accepted by the strict by-ear rules, which may be answered like a stem match.
 */
export type LinkedEntity = AiEntityMatch & { readonly parts?: readonly Span[]; readonly sound?: true };
type Mention = LinkedEntity & { cost: number; startToken: number; endToken: number };

export interface EntityResolution {
  readonly matches: readonly LinkedEntity[];
  readonly ambiguous: boolean;
  /** The town with the region's name was set aside for another place, so no single destination is certain. */
  readonly rivalTown?: boolean;
}

const aliasKeys = (name: string): string[] => tokens(name.normalize('NFC')).map(token => token.key).filter(Boolean);

// Feature words that people drop from landmark names ("Tamshaly gorge" is asked about as "Tamshaly").
const featureWords = new Set(aliasKeys(
  'mount mountain peak gorge canyon viewpoint observation deck mosque underground necropolis fort salt flat marsh ' +
  'depression museum lake cape bay inlet plateau holy place гора тау тауы ущелье шатқал шатқалы каньон смотровая ' +
  'площадка точка шолу алаңы нүктесі на мечеть мешіт мешіті подземная некрополь қорымы форт бекінісі сор соры ' +
  'солончак впадина ойпаты музей мұражайы озеро көлі мыс мүйісі залив шығанағы урочище святое киелі орны',
).map(stem));
/** A kind of place ("гора", "viewpoint"), which never identifies one on its own. */
export const isFeatureWord = (key: string): boolean => featureWords.has(stem(key));
const namedLandmarks = new Set(['natural_landmark', 'sacred_site', 'viewpoint', 'museum', 'attraction', 'heritage_site']);

// A brand that is also an ordinary word ("Teniz" = sea, "Propane") names its business only next to a word for
// that kind of business. Otherwise every question about the sea would link a hotel.
const ordinaryWords = new Set(aliasKeys(
  'теңіз море sea hotel отель мотель none terminal терминал propane пропан mandarin мандарин зелёная zelyonaya приморская ' +
  'сәлем салем достар достық бастау орда нұр nur керуен keruin шағала шагала chagala сұңқар сункар жұлдыз zhuldyz ' +
  'көктем koktem арна arna оазис oasis мерей merey думан duman керемет keremet люкс luks ' +
  'silk road шёлковый шелковый путь жібек жолы',
));
const businessWords: Readonly<Record<string, RegExp>> = {
  accommodation: /hotel|hostel|guest\s?house|motel|гостиниц|отел|хостел|мотел|қонақ\s?үй/iu,
  fuel_station: /fuel|petrol|gas\s+station|filling\s+station|азс|агзс|заправ|жанармай|бекет/iu,
};
const noBusinessWord = /(?!)/u;
// A "brand" made only of category words ("Hotel “Hotel”", «Участковый пункт полиции») is no name at all: with it,
// "what is a hotel?" would be answered from one arbitrary record.
const genericBrands = new Set(aliasKeys(
  'hotel hostel motel guesthouse guest house отель гостиница хостел мотель қонақ үй қонақүй fuel petrol gas station ' +
  'газ gaz заправка zapravka азс агзс road camping кемпинг service center centre центр обслуживание обслуживания ' +
  'база базы отдых отдыха recreation base police полиция полиции district migration миграционная участковый участкового пункт',
));
// The region and its peninsula share their name with a town. A longer name that contains it, another named place
// or the word "region" all mean the mention is not that town.
const regionNames = new Set(aliasKeys('Маңғыстау Мангистау Mañğystau Mangystau Mangistau Мангышлак Mangyshlak Маңғышлақ'));
const regionNoun = /^\s*(?:region|oblast|province|peninsula|област|облыс|регион|полуостров|түбег|түбек|өңір|аймағ|аймақ)/iu;
/** Wording that asks for a town rather than the region or a landmark. */
export const settlementNoun = /(?<!\p{L})(?:town|village|settlement|urban[- ]type|пос[её]л\p{L}*|пгт|сел(?:о|а|е|у|ом)|аул(?:а|е|у|ом)?|насел[её]нн\p{L}*\s+пункт\p{L}*|кент(?:і|тің|інің|інде|те|ке)?|ауыл(?:ы|дың|ының|ында|да)?|елді\s+мекен\p{L}*)(?!\p{L})/iu;
// Also the English possessive ("Mangystau's"), whose apostrophe the tokenizer drops.
const isRegionWord = (key: string) =>
  [...stemVariants(key)].some(value => regionNames.has(value)) || (key.endsWith('s') && regionNames.has(key.slice(0, -1)));

/** The town that carries the region's own name. */
export function sharesRegionName(place: AskKbPlace): boolean {
  return place.type === 'settlement' && Object.values(place.names).some(name => {
    const keys = aliasKeys(name ?? '');
    return keys.length === 1 && isRegionWord(keys[0]!);
  });
}

// Words of a long name that carry no identity of their own.
const nameFillers = new Set(aliasKeys('of the and объект property unesco юнеско'));

/** The same word in another grammatical form: "скальных" / "скальные", "mosque" / "mosques". */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  let prefix = 0;
  while (prefix < a.length && a[prefix] === b[prefix]) prefix++;
  return Math.abs(a.length - b.length) <= 2 && prefix >= Math.max(4, Math.min(a.length, b.length) - 2);
}

/** A name of several words that contains the region's name. Its words may come in any order. */
type Anchored = { words: readonly string[]; placeId: string };

function anchoredNames(places: readonly AskKbPlace[]): Anchored[] {
  const result = new Map<string, Anchored>();
  for (const place of places) {
    for (const name of [...Object.values(place.names), ...place.aliases]) {
      const keys = aliasKeys((name ?? '').replace(/\([^)]*\)/gu, ' '));
      const words = keys.filter(key => !isRegionWord(key) && !nameFillers.has(key));
      if (!keys.some(isRegionWord) || words.length < 2) continue;
      const forms = [words];
      // "жер асты" is also written as one word.
      for (let i = 0; i + 1 < words.length; i++) {
        if (words[i] === 'jer' && words[i + 1] === 'asti') forms.push([...words.slice(0, i), 'jerasti', ...words.slice(i + 2)]);
      }
      for (const form of forms) result.set(`${place.id} ${form.join(' ')}`, { words: form, placeId: place.id });
    }
  }
  return [...result.values()];
}

function anchoredMentions(words: readonly { key: string; start: number; end: number }[], names: readonly Anchored[]): Mention[] {
  const mentions: Mention[] = [];
  for (const [region, { key }] of words.entries()) {
    if (!isRegionWord(key)) continue;
    for (const name of names) {
      const used = new Set([region]);
      for (const wanted of name.words) {
        // The occurrence closest to the region word.
        let best = -1;
        for (const [i, word] of words.entries()) {
          if (!used.has(i) && sameWord(word.key, wanted) && (best < 0 || Math.abs(i - region) < Math.abs(best - region))) best = i;
        }
        if (best < 0) break;
        used.add(best);
      }
      if (used.size !== name.words.length + 1) continue;
      const found = [...used].sort((a, b) => a - b);
      const first = found[0]!;
      const last = found.at(-1)!;
      if (last - first + 1 > found.length + 3) continue;
      mentions.push({
        placeId: name.placeId, method: 'stem', cost: 1, startToken: first, endToken: last + 1,
        span: [words[first]!.start, words[last]!.end],
        ...(last - first + 1 > found.length ? { parts: found.map(i => [words[i]!.start, words[i]!.end] as const) } : {}),
      });
    }
  }
  return mentions;
}

/** Short forms of names, kept only when they point at exactly one place and no primary alias claims them. */
function derivedAliases(places: readonly AskKbPlace[], primary: ReadonlySet<string>): Alias[] {
  // "бозжыры" cut from "Смотровая площадка Бозжыры" is a case form of the tract's name, not a name of its own.
  const primaryRoots = new Set([...primary].map(name => name.split(' ').map(stem).join(' ')));
  const owners = new Map<string, Alias | null>();
  const fromLandmark = new Set<string>();
  // Landmarks first: a spring branded with a gorge's name must not take the short form from the gorge.
  const ordered = [...places].sort((a, b) => Number(namedLandmarks.has(b.type)) - Number(namedLandmarks.has(a.type)));
  for (const place of ordered) {
    for (const name of [...Object.values(place.names), ...place.aliases]) {
      const shortForms: string[][] = [];
      const brand = /[«“"]([^»”"]+)[»”"]/u.exec(name)?.[1];
      if (brand) shortForms.push(aliasKeys(brand));
      else if (namedLandmarks.has(place.type) && !name.includes('(')) {
        const keys = aliasKeys(name);
        const rest = keys.filter(key => !featureWords.has(stem(key)));
        if (rest.length < keys.length) shortForms.push(rest);
      }
      for (const keys of shortForms) {
        const exact = keys.join(' ');
        const root = keys.map(stem).join(' ');
        if (exact.replaceAll(' ', '').length < 5 || primary.has(exact) || primaryRoots.has(root)) continue;
        if (keys.every(key => genericBrands.has(key))) continue;
        const owner = owners.get(exact);
        if (owner === undefined) {
          const needs = !namedLandmarks.has(place.type) && keys.every(key => ordinaryWords.has(key))
            ? businessWords[place.type] ?? noBusinessWord : undefined;
          owners.set(exact, { exact, root, placeId: place.id, ...(needs ? { needs } : {}) });
          if (namedLandmarks.has(place.type)) fromLandmark.add(exact);
        } else if (owner && owner.placeId !== place.id && (namedLandmarks.has(place.type) || !fromLandmark.has(exact))) {
          owners.set(exact, null);
        }
      }
    }
  }
  return [...owners.values()].filter(alias => alias !== null);
}

/** Case endings a short last word may carry inside a longer name (transliterated keys). */
const kazakhCase = /^(?:nin|ga|ge|da|de|dan|den|nan|nen|ni|men)$/u;
const honorific = /^at(?:i|e|u|oi)$/u;
/**
 * A one-word name written with its honorific ("Бекетата", "Шопаната"). Stemming strips the honorific too
 * ("beketata" → "beke"), so a common noun with the same start ("жанармай бекеті", a fuel station) would match.
 * Such a name matches only a word that still carries the honorific.
 */
const fusedHonorific = /(?:ata|baba|ana|apa|aulie)$/u;

function keepsFusedHonorific(alias: Alias, window: readonly string[]): boolean {
  const word = alias.exact;
  if (word.includes(' ') || !fusedHonorific.test(word)) return true;
  const honor = fusedHonorific.exec(word)![0];
  const base = word.slice(0, -honor.length);
  return window.length === 1 && window[0]!.startsWith(base + honor[0]);
}

function shortCaseForm(form: string, word: string): boolean {
  // "ата" also takes Russian case vowels: Бекет-Аты, Шопан-Ате, Шакпак-Ату, Караман-Атой.
  return (form.startsWith(word) && kazakhCase.test(form.slice(word.length))) || (word === 'ata' && honorific.test(form));
}

/** Each word may carry its own case ending; short alias words must match exactly. */
function inflected(variants: readonly Set<string>[], exact: readonly string[], root: readonly string[]): boolean {
  return exact.every((word, i) => word.length >= 4
    ? variants[i]!.has(word) || (root[i]!.length >= 4 && variants[i]!.has(root[i]!))
    // A short word that ends a longer name may be inflected: Шопан-Атаның, Сұлтан-Епеге.
    : variants[i]!.has(word) ||
      (i > 0 && i === exact.length - 1 && word.length >= 3 && [...variants[i]!].some(form => shortCaseForm(form, word))));
}

export interface PlaceLinker {
  (text: string, context?: AskLocation | null, fuzzy?: boolean): EntityResolution;
  /** One place spelled by ear among these words, under the strict rules of `sound-link.ts`. */
  byEar(words: readonly SoundWord[]): SoundHit | null;
}

export function buildGazetteer(places: readonly AskKbPlace[]): PlaceLinker {
  const aliasesByTokens = new Map<number, Alias[]>();
  const primary = new Set<string>();
  function add(alias: Alias) {
    const count = alias.exact.split(' ').length;
    const bucket = aliasesByTokens.get(count);
    if (bucket) bucket.push(alias);
    else aliasesByTokens.set(count, [alias]);
  }
  for (const place of places) {
    const seen = new Set<string>();
    for (const name of [...Object.values(place.names), ...place.aliases]) {
      const keys = aliasKeys(name);
      const exact = keys.join(' ');
      if (!exact || seen.has(exact)) continue;
      seen.add(exact);
      primary.add(exact);
      add({ exact, root: keys.map(stem).join(' '), placeId: place.id });
    }
  }
  const derived = derivedAliases(places, primary);
  for (const alias of derived) add(alias);
  const anchored = anchoredNames(places);
  const regionTowns = new Set(places.filter(sharesRegionName).map(place => place.id));
  // Short forms go in as their tokenizer keys, which `foldName` reads the same way as full names.
  const guessByEar = buildSoundLinker([
    ...places.flatMap(place => [...Object.values(place.names), ...place.aliases]
      .map(name => ({ name: name ?? '', placeId: place.id }))),
    ...derived.filter(alias => !alias.needs).map(alias => ({ name: alias.exact, placeId: alias.placeId })),
  ].filter(entry => !regionTowns.has(entry.placeId)), places);
  const ids = new Set(places.map(place => place.id));
  const byNode = new Map<string, string[]>();
  for (const place of places) {
    const node = place.graph?.node_id;
    if (node) byNode.set(node, [...(byNode.get(node) ?? []), place.id]);
  }
  const byEar = (words: readonly SoundWord[]) =>
    guessByEar(words, index => tokens(words[index]!.raw).some(token => isRegionWord(token.key)));
  function link(text: string, context?: AskLocation | null, fuzzy = true): EntityResolution {
    const words = tokens(text);
    const keys = words.map(word => word.key);
    const roots = keys.map(stem);
    const variants = keys.map(stemVariants);
    const mentions: Mention[] = [];
    for (const [count, aliases] of aliasesByTokens) {
      const split = aliases.filter(alias => !alias.needs || alias.needs.test(text))
        .map(alias => [alias, alias.exact.split(' '), alias.root.split(' ')] as const);
      for (let start = 0; start + count <= words.length; start++) {
        const end = start + count;
        const exact = keys.slice(start, end).join(' ');
        const root = roots.slice(start, end).join(' ');
        const span = [words[start]!.start, words[end - 1]!.end] as const;
        const window = variants.slice(start, end);
        for (const [alias, aliasWords, aliasRoots] of split) {
          if (exact === alias.exact) mentions.push({ placeId: alias.placeId, method: 'exact', cost: 0, startToken: start, endToken: end, span });
          else if ((root === alias.root || inflected(window, aliasWords, aliasRoots)) &&
                   keepsFusedHonorific(alias, keys.slice(start, end))) mentions.push({ placeId: alias.placeId, method: 'stem', cost: 1, startToken: start, endToken: end, span });
          else if (fuzzy && alias.exact.length >= 6 && Math.abs(exact.length - alias.exact.length) <= 2) {
            const limit = alias.exact.length >= 10 ? 2 : 1;
            const exactDistance = editDistance(exact, alias.exact, limit);
            // Heavily stripped roots are too short to tell names apart (Жаңа is not Manata).
            const rootDistance = Math.min(root.length, alias.root.length) >= 5 &&
              Math.abs(root.length - alias.root.length) <= limit ? editDistance(root, alias.root, limit) : Infinity;
            const distance = Math.min(exactDistance, rootDistance);
            if (distance <= limit) mentions.push({ placeId: alias.placeId, method: 'fuzzy', cost: 2 + distance, startToken: start, endToken: end, span });
          }
        }
      }
    }
    // A name matched across other words must not swallow another place named between them.
    for (const wide of anchoredMentions(words, anchored)) {
      const swallowed = wide.parts && mentions.some(other => other.method !== 'fuzzy' && other.placeId !== wide.placeId &&
        !regionTowns.has(other.placeId) && other.startToken >= wide.startToken && other.endToken <= wide.endToken &&
        wide.parts!.every(([start, end]) => other.span![1] <= start || other.span![0] >= end));
      if (!swallowed) mentions.push(wide);
    }
    // A longer full name beats a shorter one inside it even when it is inflected; fuzzy guesses always rank last.
    const guess = (mention: Mention) => Number(mention.method === 'fuzzy');
    mentions.sort((a, b) => guess(a) - guess(b) || (b.endToken - b.startToken) - (a.endToken - a.startToken) ||
      a.cost - b.cost || a.startToken - b.startToken || compareId(a.placeId, b.placeId));
    const chosen: Mention[] = [];
    let ambiguous = false;
    for (const mention of mentions) {
      const overlaps = chosen.find(previous => mention.startToken < previous.endToken && mention.endToken > previous.startToken);
      if (!overlaps) chosen.push(mention);
      else if (overlaps.cost === mention.cost && overlaps.startToken === mention.startToken &&
               overlaps.endToken === mention.endToken && overlaps.placeId !== mention.placeId) ambiguous = true;
    }
    // "Torysh in Mangystau" and "Mangystau Region" mean the region, not the town of the same name.
    const townNamed = settlementNoun.test(text);
    const specific = chosen.some(mention => mention.method !== 'fuzzy' && !regionTowns.has(mention.placeId));
    let rivalTown = false;
    const kept = chosen.filter(mention => {
      if (!regionTowns.has(mention.placeId) || mention.endToken - mention.startToken > 1) return true;
      if (regionNoun.test(text.slice(mention.span![1]))) return false;
      if (townNamed || !specific) return true;
      rivalTown = true;
      return false;
    });
    // Only when no name was found as written: a place spelled by ear. An older guess at another place wins
    // the argument by silencing both readings.
    if (fuzzy && !mentions.some(mention => mention.method !== 'fuzzy')) {
      const heard = byEar(words);
      if (heard && kept.every(mention => mention.placeId === heard.placeId)) {
        return { matches: [{ placeId: heard.placeId, method: 'fuzzy', sound: true, span: heard.span }], ambiguous: false };
      }
    }
    if (kept.length) {
      const seen = new Set<string>();
      return {
        matches: kept.sort((a, b) => a.startToken - b.startToken).flatMap(({ placeId, method, span, parts }) => {
          if (seen.has(placeId)) return [];
          seen.add(placeId);
          return [{ placeId, method, span, ...(parts ? { parts } : {}) }];
        }),
        ambiguous,
        ...(rivalTown ? { rivalTown } : {}),
      };
    }
    const references = [context?.target, context?.node];
    for (const id of references) {
      if (!id) continue;
      if (ids.has(id)) return { matches: [{ placeId: id, method: 'context', span: null }], ambiguous: false };
      const mapped = byNode.get(id);
      if (mapped?.length === 1) return { matches: [{ placeId: mapped[0]!, method: 'context', span: null }], ambiguous: false };
      if (mapped?.length) return { matches: [], ambiguous: true };
    }
    return { matches: [], ambiguous: false };
  }
  return Object.assign(link, { byEar });
}

export function compareId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
