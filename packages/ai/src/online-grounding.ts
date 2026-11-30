// The check that stands between a language model and the traveller. A citation id returned by the model proves
// nothing, so the text itself is compared with the evidence in both directions: each sentence may use only the
// content words and numbers of one cited evidence clause, and no evidence may be left out. What a word-level
// check cannot protect (negations, several numbers, estimates, safety fields, calculations) is copied exactly.
// Known limit: inside one clause, swapping which noun a word describes passes.
import type { AiLanguage } from '@remiel/contracts/ai-runtime';

export interface Unit {
  readonly id: string;
  /** The sentence the offline answer shows for this evidence. */
  readonly text: string;
  /** What the app shows instead, when part of the offline sentence must stay on the device. */
  readonly shown?: string;
  readonly citations: readonly string[];
  /** Set for evidence that may be rephrased. Sentences of different places must not be merged. */
  readonly rephrasable?: { readonly placeId: string; readonly names: readonly string[] };
}

export interface Sentence {
  readonly text: string;
  readonly citations: readonly string[];
}

// Sanity limits only: every piece is checked on its own. A copied description with sourced history runs long.
const MAX_SENTENCES = 24;
const MAX_LENGTH = 2000;

const flat = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim();
const fold = (text: string) => flat(text).toLowerCase().replaceAll('ё', 'е');

// "17 078", "17,078" and "17078" are one number; "12,5" is "12.5".
export function numbers(text: string): string[] {
  const joined = text.replace(/(?<=\d)[\s,](?=\d{3}(?!\d))/gu, '');
  return [...joined.matchAll(/\d+(?:[.,:]\d+)*/gu)].map(match => match[0].replaceAll(',', '.'));
}

const words = (text: string): string[] =>
  fold(text).replace(/n['’]t(?!\p{L})/gu, ' not').match(/[\p{L}\p{M}]+/gu) ?? [];

// Words that carry no claim of their own. Direction, time, quantity, permission and yes/no words are absent
// on purpose: "before", "only", "may" or "yes" change what a sentence says.
const connectives: Readonly<Record<AiLanguage, ReadonlySet<string>>> = {
  en: new Set(('a an the is are be being it its this that these those and or but of in on at to for with by from ' +
    'as there here also which who has have s located situated known').split(' ')),
  ru: new Set(('это этот эта эти и а но или в во на к ко с со по из о об для как где что который которая которое которые ' +
    'котором которой является являются находится находятся расположен расположена расположено расположены известен известна ' +
    'известно также здесь там есть его ее их он она оно они собой представляет').split(' ')),
  kk: new Set(('бұл ол осы сол және немесе мен пен бен де да те та бойынша үшін болып табылады орналасқан бар деп аталады ' +
    'ретінде оның').split(' ')),
};

const endings: Readonly<Record<AiLanguage, ReadonlySet<string>>> = {
  // Plural and verb "s" only: "close" / "closed" and "not" / "note" are different statements.
  en: new Set(['s', 'es']),
  ru: new Set(('а я о е и ы у ю ь й ой ей ий ый ая яя ое ее ые ие ого его ому ему ым им ом ем ых их ую юю ами ями ах ях ' +
    'ов ев ам ям ью ия ию ии ией').split(' ')),
  // No single "м", "а" or "е": together they would spell the negating "-ма" / "-ме" (келме is not кел).
  kk: new Set(('ның нің дың дің тың тің ға ге қа ке на не ны ні ды ді ты ті н да де та те нда нде ' +
    'дан ден тан тен нан нен мен бен пен лар лер дар дер тар тер ы і сы сі ғы гі қы кі').split(' ')),
};

function isEnding(value: string, lang: AiLanguage, depth = 3): boolean {
  if (!value) return true;
  if (!depth) return false;
  for (let cut = 1; cut <= value.length; cut++) {
    if (endings[lang].has(value.slice(0, cut)) && isEnding(value.slice(cut), lang, depth - 1)) return true;
  }
  return false;
}

/** The same word, possibly with another grammatical ending. A negating infix (расталмаған) is not an ending. */
export function sameForm(a: string, b: string, lang: AiLanguage): boolean {
  if (a === b) return true;
  let prefix = 0;
  while (prefix < a.length && a[prefix] === b[prefix]) prefix++;
  for (; prefix >= 3; prefix--) {
    if (isEnding(a.slice(prefix), lang) && isEnding(b.slice(prefix), lang)) return true;
  }
  return false;
}

// A false positive only makes the check stricter: that evidence clause then has to be copied exactly.
const negations: Readonly<Record<AiLanguage, RegExp>> = {
  en: /^(?:no|not|never|without|cannot|nor|none|neither|nothing|nobody|unverified|unknown|unconfirmed)$/u,
  ru: /^(?:не|нет|ни|без|нельзя|никогда|никто|ничего|неизвестн\p{L}*|непроверенн?\p{L}*)$/u,
  kk: /^(?:емес|жоқ|\p{L}{2,}(?:ма|ме|ба|бе|па|пе)(?:ған|ген|йды|йді|йтін|ді|ды|ңыз|ңіз|стан|стен|й|у|са|се|ңдар|ңдер)\p{L}*)$/u,
};

const clauses = (text: string) => flat(text).split(/(?<=[.!?;])\s+/u).filter(Boolean);

/** A clause that a reordering could turn into another claim. It is only accepted word for word. */
const isExact = (clause: string, lang: AiLanguage) =>
  words(clause).some(word => negations[lang].test(word)) || numbers(clause).length > 1;

/** False when every clause of the evidence has to be copied, so a model could not improve on the offline text. */
export function canRephrase(text: string, lang: AiLanguage): boolean {
  return clauses(text).some(clause => !isExact(clause, lang));
}

/** Removes whole occurrences of an exact clause. Its words then cannot support anything else in the sentence. */
function remove(text: string, clause: string): { rest: string; found: boolean } {
  const escaped = fold(clause).replace(/[.!?;]+$/u, '').replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const rest = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'gu'), ' ');
  return { rest, found: rest !== text };
}

/** Why the answer is not supported by the evidence, or null when every check passes. */
export function groundingProblem(sentences: readonly Sentence[], units: readonly Unit[], lang: AiLanguage): string | null {
  if (!sentences.length || sentences.length > MAX_SENTENCES) return 'sentence_count';
  const byId = new Map(units.map(unit => [unit.id, unit]));
  const used = new Set<string>();
  const kept = new Set<string>();
  // For each free evidence clause: the words and numbers of the answer sentences that rephrase it.
  const rephrased = new Map<string, { words: string[]; numbers: string[] }>();
  const content = (text: string) => words(text).filter(word => !connectives[lang].has(word));
  const among = (word: string, list: readonly string[]) => list.some(other => sameForm(word, other, lang));
  for (const sentence of sentences) {
    const text = flat(sentence.text);
    if (!/\p{L}/u.test(text) || text.length > MAX_LENGTH) return 'sentence_shape';
    if (/https?:|www\.|[`*<>[\]{}|]|^#/iu.test(text)) return 'markup';
    if (!sentence.citations.length || sentence.citations.some(id => !byId.has(id))) return 'unknown_citation';
    const cited = [...new Set(sentence.citations)].map(id => byId.get(id)!);
    for (const unit of cited) used.add(unit.id);
    if (cited.some(unit => !unit.rephrasable)) {
      if (cited.length !== 1 || text !== flat(cited[0]!.text)) return 'verbatim_changed';
      continue;
    }
    if (new Set(cited.map(unit => unit.rephrasable!.placeId)).size !== 1) return 'places_mixed';
    if (text.includes('?')) return 'sentence_shape';
    const names = cited.flatMap(unit => unit.rephrasable!.names).join(' ');
    // An item may hold several sentences; each is checked on its own, split the same way as the evidence.
    for (const piece of clauses(text)) {
      let rest = fold(piece);
      const free: { key: string; clause: string }[] = [];
      for (const unit of cited) {
        for (const [index, clause] of clauses(unit.text).entries()) {
          const key = `${unit.id}/${index}`;
          if (!isExact(clause, lang)) {
            free.push({ key, clause });
            continue;
          }
          const result = remove(rest, clause);
          rest = result.rest;
          if (result.found) kept.add(key);
        }
      }
      const said = content(rest);
      const figures = numbers(rest);
      // Free clauses hold no negation, so any negating word left here is new.
      if (said.some(word => negations[lang].test(word))) return 'unsupported_word';
      if (!said.length && !figures.length) continue;
      const allowedNumbers = new Set(numbers([...free.map(item => item.clause), names].join(' ')));
      if (figures.some(value => !allowedNumbers.has(value))) return 'unsupported_number';
      // The rest rephrases one evidence clause: words of several clauses can form a new claim.
      const sources = free.filter(({ clause }) => {
        const support = words(`${clause} ${names}`);
        const own = new Set(numbers(`${clause} ${names}`));
        return said.every(word => among(word, support)) && figures.every(value => own.has(value));
      });
      if (!sources.length) return 'unsupported_word';
      // A sentence made of the place name alone fits every clause; it counts for the best match only.
      const score = (clause: string) => content(clause).filter(word => among(word, said)).length;
      const best = sources.reduce((a, b) => score(b.clause) > score(a.clause) ? b : a);
      const entry = rephrased.get(best.key) ?? { words: [], numbers: [] };
      entry.words.push(...said);
      entry.numbers.push(...figures);
      rephrased.set(best.key, entry);
    }
  }
  for (const unit of units) {
    if (!used.has(unit.id)) return 'evidence_unused';
    if (!unit.rephrasable) continue;
    // The place name may be shortened ("the cape"); every other content word of the evidence must survive.
    const nameWords = words(unit.rephrasable.names.join(' '));
    for (const [index, clause] of clauses(unit.text).entries()) {
      const key = `${unit.id}/${index}`;
      if (isExact(clause, lang)) {
        if (!kept.has(key)) return 'caveat_changed';
        continue;
      }
      const required = content(clause).filter(word => !nameWords.includes(word));
      const entry = rephrased.get(key) ?? { words: [], numbers: [] };
      if (required.some(word => !among(word, entry.words)) ||
          numbers(clause).some(value => !entry.numbers.includes(value))) return 'evidence_dropped';
    }
  }
  return null;
}
