// The gazetteer's last resort: a place name spelled by ear ("Бочира", "Бикет атаға"). A wrong link would turn a
// refusal into a wrong answer, so this is far stricter than the place picker: whole names of places people
// travel to, one clear winner, and no guessing between two readings.
import { foldName, soundKey } from './fuzzy.ts';
import type { AskKbPlace } from './types.ts';

/** Businesses and service points carry brand names that are ordinary words, so they are never guessed. */
export const guessableTypes: ReadonlySet<string> = new Set([
  'natural_landmark', 'sacred_site', 'viewpoint', 'museum', 'attraction', 'heritage_site', 'protected_area', 'settlement',
]);

/** Letters of the folded name needed to accept the same sound, and to also accept one wrong letter. */
const MIN_SOUND_LETTERS = 6;
const MIN_TYPO_LETTERS = 8;

const kazakhCaseEndings = [
  'nin', 'din', 'tin', 'dan', 'den', 'tan', 'ten', 'nan', 'nen', 'men', 'ben', 'pen',
  'ga', 'ge', 'ka', 'ke', 'na', 'ne', 'da', 'de', 'ta', 'te', 'ni', 'di', 'ti',
];

export interface SoundName { readonly name: string; readonly placeId: string }
export interface SoundWord { readonly raw: string; readonly start: number; readonly end: number }
export interface SoundHit { readonly placeId: string; readonly span: readonly [number, number] }

interface Target { readonly placeId: string; readonly sound: string; readonly letters: number; readonly words: number }

/** Russian case forms of a name: Бозжыры, Бозжире; Тузбаира, Торышу. */
function declined(sound: string): string[] {
  if (sound.endsWith('a')) return ['i', 'e', 'u', 'oi'].map(ending => sound.slice(0, -1) + ending);
  return /[aeiou]$/u.test(sound) ? [] : ['a', 'u', 'om', 'em', 'e'].map(ending => sound + ending);
}

/** What was heard, and what is left of it without a Kazakh case ending. */
function readingsOf(heard: string): string[] {
  return [heard, ...kazakhCaseEndings
    .filter(ending => heard.endsWith(ending) && heard.length - ending.length >= 5)
    .map(ending => heard.slice(0, -ending.length))];
}

/**
 * `editDistance(a, b) === 1`, without building the table: this runs for every window of a question.
 * One letter changed, added or dropped, or two neighbours swapped.
 */
export function oneEditApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const bucket = map.get(key);
  if (bucket) bucket.push(value);
  else map.set(key, [value]);
}

export function buildSoundLinker(names: readonly SoundName[], places: readonly AskKbPlace[]) {
  const allowed = new Set(places.filter(place => guessableTypes.has(place.type ?? '')).map(place => place.id));
  const targets = new Map<string, Target>();
  for (const { name, placeId } of names) {
    if (!allowed.has(placeId)) continue;
    const folded = foldName(name.replace(/\([^)]*\)/gu, ' '));
    const sound = soundKey(folded);
    const letters = folded.replaceAll(' ', '').length;
    if (letters < MIN_SOUND_LETTERS || sound.length < 5) continue;
    targets.set(`${placeId} ${sound}`, { placeId, sound, letters, words: folded.split(' ').length });
  }
  // The same sound is a lookup; only longer names are compared letter by letter, grouped by their first letter.
  const bySound = new Map<string, Target[]>();
  const byInitial = new Map<string, { form: string; target: Target }[]>();
  let longest = 0;
  let widest = 0;
  for (const target of targets.values()) {
    longest = Math.max(longest, target.words + 1);
    // A heard form is longest as a case form plus a Kazakh ending.
    widest = Math.max(widest, target.sound.length + 6);
    for (const form of [target.sound, ...declined(target.sound)]) {
      push(bySound, form, target);
      if (target.letters >= MIN_TYPO_LETTERS) push(byInitial, form[0]!, { form, target });
    }
  }

  /** `skip` marks words that can never be part of a guessed name (the region's own name). */
  return function guess(words: readonly SoundWord[], skip: (index: number) => boolean): SoundHit | null {
    const hits: { placeId: string; cost: number; from: number; to: number }[] = [];
    const folded = words.map(word => foldName(word.raw));
    for (let from = 0; from < words.length; from++) {
      let joined = '';
      for (let to = from + 1; to <= Math.min(words.length, from + longest); to++) {
        if (skip(to - 1)) break;
        joined += folded[to - 1];
        const heard = soundKey(joined);
        if (heard.length > widest) break;
        if (heard.length < 5) continue;
        // A name may be split once more than written ("Шер кала"), never glued to unrelated neighbours.
        const offer = (target: Target, cost: 0 | 1) => {
          if (to - from <= target.words + 1) hits.push({ placeId: target.placeId, cost, from, to });
        };
        for (const reading of readingsOf(heard)) {
          for (const target of bySound.get(reading) ?? []) offer(target, 0);
          for (const { form, target } of byInitial.get(reading[0]!) ?? []) {
            // A letter added after the whole name usually makes another word ("бекет атау" is a station's name).
            if (!reading.startsWith(target.sound) && oneEditApart(reading, form)) offer(target, 1);
          }
        }
      }
    }
    if (!hits.length) return null;
    hits.sort((a, b) => a.cost - b.cost || (b.to - b.from) - (a.to - a.from) || a.from - b.from);
    const best = hits[0]!;
    // One clear winner: another place that also sounds right, here or elsewhere in the text, means no link.
    const rival = hits.some(hit => hit.placeId !== best.placeId &&
      (hit.cost <= best.cost || (hit.from < best.to && hit.to > best.from)));
    if (rival) return null;
    // Among equally good windows take the shortest, so a neighbouring word is not swallowed.
    const tight = hits.filter(hit => hit.placeId === best.placeId && hit.cost === best.cost)
      .sort((a, b) => (a.to - a.from) - (b.to - b.from) || a.from - b.from)[0]!;
    return { placeId: best.placeId, span: [words[tight.from]!.start, words[tight.to - 1]!.end] };
  };
}
