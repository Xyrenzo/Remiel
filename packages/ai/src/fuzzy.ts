// Typo-tolerant name matching for Kazakh, Russian and English spellings in Cyrillic or Latin.
// Shared by the mobile place picker ("@remiel/ai/fuzzy") and the assistant's gazetteer fallback.
// No imports on purpose: the picker must not pull in the question pipeline.

const cyrillic: Readonly<Record<string, string>> = {
  а: 'a', ә: 'a', б: 'b', в: 'v', г: 'g', ғ: 'g', д: 'd', е: 'e', ё: 'e', ж: 'j', з: 'z',
  и: 'i', й: 'i', к: 'k', қ: 'k', л: 'l', м: 'm', н: 'n', ң: 'n', о: 'o', ө: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ұ: 'u', ү: 'u', ф: 'f', х: 'h', һ: 'h',
  ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', і: 'i', ь: '', э: 'e', ю: 'iu', я: 'ia',
};
// Latin letters that must be read before diacritics are stripped (ş would otherwise become s).
const special: Readonly<Record<string, string>> = { ş: 'sh', ç: 'ch', ı: 'i' };

function pass(text: string): string {
  return [...text.normalize('NFC').toLowerCase()].map(ch => cyrillic[ch] ?? special[ch] ?? ch).join('')
    .normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/['’‘`´ʼʻ]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    // One spelling per sound: English, Russian-style and Kazakh Latin transliterations meet here.
    .replace(/dzh|zh|dj/g, 'j').replace(/kh/g, 'h').replace(/gh/g, 'g').replace(/ph/g, 'f')
    .replace(/ck|q|c(?!h)/g, 'k').replace(/w/g, 'u').replace(/x/g, 'h').replace(/y/g, 'i')
    .replace(/(?<![a-z])ie/g, 'e')
    .replace(/(\p{L})\1+/gu, '$1');
}

/**
 * Lower-case Latin spelling with single spaces: Kazakh letters fold to their base sound, doubled letters and
 * diacritics disappear. Idempotent.
 */
export function foldName(text: string): string {
  let value = pass(text);
  // Collapsing letters can create a new digraph ("zzh"), so run until nothing changes.
  for (let round = 0; round < 8; round++) {
    const next = pass(value);
    if (next === value) break;
    value = next;
  }
  return value;
}

/**
 * Coarser key of a folded name without spaces: the sounds tourists swap (ж, з, ш, ч, дж) become one letter.
 * "Бочира", "Божзира", "Bozhira" and "Бозжыра" share it. Idempotent.
 */
export function soundKey(folded: string): string {
  return folded.replaceAll(' ', '').replace(/ch|sh|j|z/g, 'z').replace(/(\p{L})\1+/gu, '$1');
}

/** Edit distance with adjacent transpositions. Returns `max + 1` as soon as the distance must exceed `max`. */
export function editDistance(a: string, b: string, max = Number.POSITIVE_INFINITY): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let beforePrior: number[] = [];
  let prior = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let rowBest = i;
    for (let j = 1; j <= b.length; j++) {
      let best = Math.min(current[j - 1]! + 1, prior[j]! + 1, prior[j - 1]! + Number(a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, beforePrior[j - 2]! + 1);
      }
      current.push(best);
      if (best < rowBest) rowBest = best;
    }
    if (rowBest > max) return max + 1;
    beforePrior = prior;
    prior = current;
  }
  const distance = prior[b.length]!;
  return distance > max ? max + 1 : distance;
}

/** Words that describe what a place is. They help ranking but never identify a place on their own. */
const genericWords: ReadonlySet<string> = new Set(foldName(
  'mount mountain peak gorge canyon viewpoint observation deck point mosque underground necropolis fort salt flat marsh ' +
  'depression museum lake cape bay inlet plateau holy place tract valley city town village settlement station ' +
  'reserve nature sanctuary spring well hotel the of to in near ' +
  'гора горы горе гору тау тауы ущелье шатқал шатқалы каньон смотровая площадка точка шолу алаңы нүктесі на ' +
  'мечеть мешіт мешіті подземная некрополь қорымы форт бекінісі сор соры солончак впадина ойпаты музей мұражайы ' +
  'озеро көлі мыс мүйісі залив шығанағы урочище трактісі святое киелі орны долина алқабы плато үстірті ' +
  'город села село поселок посёлок пос аул ауыл ауылы қала қаласы кент кенті заповедник қорық қорығы в до из',
).split(' '));

function core(folded: string): string {
  return folded.split(' ').filter(word => !genericWords.has(word)).join(' ');
}

export type NameMatchKind = 'exact' | 'prefix' | 'word' | 'contains' | 'sound' | 'typo' | 'tokens' | 'similar';

export interface NameEntry {
  readonly id: string;
  /** Names and aliases in every language. */
  readonly names: readonly string[];
}

export interface NameMatch {
  readonly id: string;
  /** 0…1, higher is closer. */
  readonly score: number;
  readonly kind: NameMatchKind;
  /** The name or alias that matched, as written in the source. */
  readonly alias: string;
}

/** Kinds where the typed text itself is part of a name; the others are guesses about a misspelling. */
export function isLiteralMatch(kind: NameMatchKind): boolean {
  return kind === 'exact' || kind === 'prefix' || kind === 'word' || kind === 'contains';
}

interface Key {
  readonly folded: string;
  readonly compact: string;
  readonly sound: string;
  readonly words: readonly string[];
  readonly wordSounds: readonly string[];
}

interface Form {
  readonly alias: string;
  readonly full: Key;
  /** The name without feature words ("гора Шеркала" → "Шеркала"), if that differs and something is left. */
  readonly core: Key | null;
  /** Misspellings are only searched in the name itself, never in a "(near Aktau)" remark. */
  readonly fuzzy: { readonly full: Key; readonly core: Key | null } | null;
}

function key(folded: string): Key {
  const words = folded.split(' ');
  return { folded, compact: words.join(''), sound: soundKey(folded), words, wordSounds: words.map(soundKey) };
}

function pair(text: string): { full: Key; core: Key | null } | null {
  const folded = foldName(text);
  if (!folded) return null;
  const rest = core(folded);
  return { full: key(folded), core: rest && rest !== folded ? key(rest) : null };
}

function form(alias: string): Form | null {
  const own = pair(alias);
  if (!own) return null;
  const bare = alias.replace(/\([^)]*\)/gu, ' ');
  return { alias, ...own, fuzzy: bare === alias ? own : pair(bare) };
}

/** Edits allowed between two sound keys, by the length of what was typed. Short names are too alike to guess. */
export function allowedEdits(length: number): number {
  return length < 4 ? 0 : length < 8 ? 1 : 2;
}

interface Query {
  readonly full: Key;
  readonly core: Key | null;
}

function literal(query: Query, target: Form): { score: number; kind: NameMatchKind } | null {
  const q = query.full;
  const t = target.full;
  if (t.compact === q.compact) return { score: 1, kind: 'exact' };
  const sorted = (name: Key) => [...name.words].sort().join(' ');
  if (q.words.length > 1 && sorted(t) === sorted(q)) return { score: 0.98, kind: 'exact' };
  if (target.core && target.core.compact === (query.core ?? q).compact) return { score: 0.96, kind: 'exact' };
  const share = (name: Key) => Math.min(1, q.compact.length / name.compact.length);
  if (t.compact.startsWith(q.compact)) return { score: 0.9 + 0.04 * share(t), kind: 'prefix' };
  if (` ${t.folded}`.includes(` ${q.folded}`)) return { score: 0.86 + 0.02 * share(t), kind: 'word' };
  if (q.compact.length >= 2 && (t.folded.includes(q.folded) || t.compact.includes(q.compact))) {
    return { score: 0.75 + 0.02 * share(t), kind: 'contains' };
  }
  return null;
}

function bigrams(text: string): Set<string> {
  const found = new Set<string>();
  for (let i = 0; i + 3 <= text.length; i++) found.add(text.slice(i, i + 3));
  return found;
}

function dice(a: string, b: string): number {
  const left = bigrams(a);
  const right = bigrams(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const gram of left) if (right.has(gram)) shared++;
  return 2 * shared / (left.size + right.size);
}

/** Every distinguishing word typed has a counterpart in the name, in any order. */
function tokenScore(query: Key, name: Key): number {
  const wanted = query.words.map((word, i) => [word, query.wordSounds[i]!] as const).filter(([word]) => !genericWords.has(word));
  if (!wanted.length || query.words.length < 2) return 0;
  let total = 0;
  const used = new Set<number>();
  for (const [word, sound] of wanted) {
    let best = 0;
    let at = -1;
    for (const [i, other] of name.wordSounds.entries()) {
      if (used.has(i)) continue;
      const value = name.words[i] === word ? 1 : other === sound ? 0.9 :
        word.length >= 3 && name.words[i]!.startsWith(word) ? 0.8 :
        sound.length >= 5 && editDistance(sound, other, 1) <= 1 ? 0.7 : 0;
      if (value > best) { best = value; at = i; }
    }
    if (!best) return 0;
    used.add(at);
    total += best;
  }
  return total / wanted.length;
}

function approximate(q: Key, t: Key): { score: number; kind: NameMatchKind } | null {
  const length = q.sound.length;
  let found: { score: number; kind: NameMatchKind } | null = null;
  const offer = (score: number, kind: NameMatchKind) => {
    if (!found || score > found.score) found = { score, kind };
  };
  if (length >= 3 && q.sound === t.sound) offer(0.84, 'sound');
  else if (length >= 4 && t.sound.startsWith(q.sound)) offer(0.72, 'sound');
  const limit = allowedEdits(length);
  if (limit && q.sound !== t.sound) {
    const distance = editDistance(q.sound, t.sound, limit);
    // In a short word a different first letter makes a different name.
    if (distance <= limit && (length > 5 || q.sound[0] === t.sound[0])) {
      // The finer spelling separates names that sound alike after folding.
      const spelled = editDistance(q.compact, t.compact, 5);
      offer(0.7 - 0.12 * (distance - 1) - 0.01 * spelled - (q.sound[0] === t.sound[0] ? 0 : 0.04), 'typo');
    } else if (length >= 5 && t.sound.length > length && q.sound[0] === t.sound[0] &&
               editDistance(q.sound, t.sound.slice(0, length), 1) <= 1) {
      // Still typing, with a mistake already made.
      offer(0.52, 'typo');
    }
  }
  const words = tokenScore(q, t);
  if (words) offer(0.45 + 0.2 * words, 'tokens');
  if (!found && length >= 6) {
    const similar = dice(q.sound, t.sound);
    if (similar >= 0.6) offer(0.2 + 0.3 * similar, 'similar');
  }
  return found;
}

function guess(query: Query, target: Form): { score: number; kind: NameMatchKind } | null {
  if (!target.fuzzy) return null;
  const { full, core: rest } = target.fuzzy;
  let best = approximate(query.full, full);
  // Compare without feature words too, at a small cost, so "гора Шеркола" finds "Шерқала".
  const pairs: [Key | null, Key | null][] = [[query.full, rest], [query.core, full], [query.core, rest]];
  for (const [q, t] of pairs) {
    if (!q || !t) continue;
    const found = approximate(q, t);
    if (found && (!best || found.score - 0.02 > best.score)) best = { score: found.score - 0.02, kind: found.kind };
  }
  return best;
}

/** Precomputes the keys of every name once; `search` is then cheap enough to run on each keystroke. */
export function createNameIndex(entries: readonly NameEntry[]) {
  const indexed = entries.map(entry => ({
    id: entry.id,
    forms: [...new Set(entry.names)].map(form).filter(value => value !== null),
  }));
  /** The best match of every entry that matches at all, closest first. */
  return function search(text: string): NameMatch[] {
    const own = pair(text);
    if (!own) return [];
    // A query made of feature words only ("гора", "мечеть") has nothing to guess from.
    const identifies = own.full.words.some(word => !genericWords.has(word));
    const results: NameMatch[] = [];
    for (const { id, forms } of indexed) {
      let best: NameMatch | null = null;
      for (const target of forms) {
        const found = literal(own, target) ?? (identifies ? guess(own, target) : null);
        if (found && (!best || found.score > best.score)) best = { id, alias: target.alias, ...found };
      }
      if (best) results.push(best);
    }
    return results.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  };
}
