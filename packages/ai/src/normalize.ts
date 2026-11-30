import type { AiLanguage } from '@remiel/contracts/ai-runtime';

const cyrillic: Record<string, string> = {
  а: 'a', ә: 'a', б: 'b', в: 'v', г: 'g', ғ: 'g', д: 'd', е: 'e', ё: 'e', ж: 'j', з: 'z',
  и: 'i', й: 'i', к: 'k', қ: 'k', л: 'l', м: 'm', н: 'n', ң: 'n', о: 'o', ө: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ұ: 'u', ү: 'u', ф: 'f', х: 'h', һ: 'h',
  ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', і: 'i', ь: '', э: 'e', ю: 'iu', я: 'ia',
};
const latin: Record<string, string> = {
  ı: 'i', q: 'k', w: 'u', x: 'h', c: 'ts', ş: 'sh', ç: 'ch',
};

export function skeleton(word: string): string {
  return [...word.normalize('NFC').toLowerCase()].map(ch => cyrillic[ch] ?? latin[ch] ?? ch).join('')
    .normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/dzh|zh|dj/g, 'j').replace(/kh/g, 'h').replace(/y/g, 'i').replace(/(.)\1+/gu, '$1');
}

export interface AiToken { raw: string; key: string; start: number; end: number }
export function tokens(text: string): AiToken[] {
  return [...text.matchAll(/[\p{L}\p{N}]+(?:[’'][\p{L}\p{N}]+)*/gu)].map(match => ({
    raw: match[0]!, key: skeleton(match[0]!.replace(/[’']/g, '')),
    start: match.index!, end: match.index! + match[0]!.length,
  }));
}

const kazakhSuffixes = [
  'lardin', 'lerdin', 'lardan', 'lerden', 'larga', 'lerge', 'dagi', 'degi', 'tagi', 'tegi',
  'nin', 'din', 'tin', 'dan', 'den', 'tan', 'ten', 'nan', 'nen', 'men', 'ben', 'pen',
  'lar', 'ler', 'dar', 'der', 'tar', 'ter', 'ga', 'ge', 'ka', 'ke', 'na', 'ne',
  'da', 'de', 'ta', 'te', 'ni', 'di', 'ti', 'si',
];
const russianSuffixes = ['iami', 'ami', 'iam', 'am', 'ogo', 'emu', 'ah', 'iah', 'ov', 'ev', 'ei', 'oi', 'om', 'em', 'ii', 'ia', 'ie', 'iu', 'ui', 'ai', 'a', 'i', 'u', 'e', 'o'];
const inflections = [...kazakhSuffixes, ...russianSuffixes];

export function stem(token: string): string {
  for (let pass = 0; pass < 2; pass++) {
    const suffix = inflections.find(value => token.endsWith(value) && token.length >= value.length + 4);
    if (!suffix) break;
    token = token.slice(0, -suffix.length);
  }
  return token;
}

/** Every plausible one- or two-suffix reading. Greedy stemming alone over-strips names (Сенека → sene). */
export function stemVariants(token: string): Set<string> {
  const found = new Set([token]);
  let layer = [token];
  for (let pass = 0; pass < 2; pass++) {
    layer = layer.flatMap(value => inflections
      .filter(suffix => value.endsWith(suffix) && value.length >= suffix.length + 4)
      .map(suffix => value.slice(0, -suffix.length)));
    for (const value of layer) found.add(value);
  }
  return found;
}

const stop = new Set([
  'и', 'в', 'на', 'ли', 'не', 'или', 'где', 'как', 'что', 'какие', 'можно', 'до', 'по', 'с',
  'is', 'it', 'to', 'a', 'the', 'in', 'of', 'for', 'at', 'can', 'where', 'what', 'near', 'there', 'and', 'an',
  'бар', 'ма', 'ме', 'ба', 'бе', 'па', 'пе', 'қай', 'қалай', 'жер', 'бола',
].map(skeleton));

export function lexicalTokens(text: string, normalized: boolean): string[] {
  return tokens(text.normalize('NFC')).flatMap(({ raw, key }) =>
    normalized ? (!key || stop.has(key) ? [] : [stem(key)]) : [raw.toLowerCase()]);
}

const kkSpecific = /[әғқңөұүһі]/iu;
const cyr = /\p{Script=Cyrillic}/u;
const kkCyrillic = /^(ма|ме|ба|бе|па|пе|бар|жоқ|жок|қай|кай|қайда|кайда|қалай|калай|неше|керек|бола|барамыз|беріңіз|болады)$/iu;
const kkLatin = /^(ma|me|ba|be|pa|pe|bar|jo[qk]|[qk]ai|[qk]aida|[qk]alai|kerek|bola|baramyz|baramiz|baylanys|bailanys)$/iu;
const enCue = /^(what|where|when|how|which|why|could|can|will|is|are|do|does|the|please|nearest|route|rules)$/iu;
const ruCue = /^(как|где|когда|сколько|какие|какой|можно|ли|нужно|есть|нет|ближайшая|что)$/iu;

export function detectLanguage(text: string, explicit?: AiLanguage | null, entities: readonly { span: readonly [number, number] | null }[] = []): AiLanguage {
  if (explicit === 'kk' || explicit === 'ru' || explicit === 'en') return explicit;
  const all = tokens(text);
  let words = all.filter(word => !entities.some(({ span }) => span && word.start >= span[0] && word.end <= span[1]));
  if (!words.length) words = all;
  // An interrogative in the main clause is more informative than a foreign place name.
  if (words.some(({ raw }) => kkCyrillic.test(raw) && raw.length > 2) ||
      words.some(({ raw }) => kkLatin.test(raw) && raw.length > 2)) return 'kk';
  const en = words.filter(({ raw }) => enCue.test(raw)).length;
  const ru = words.filter(({ raw }) => ruCue.test(raw)).length;
  if (en > ru) return 'en';
  if (ru > en) return 'ru';
  if (words.some(({ raw }) => kkSpecific.test(raw) || /[áǵńóúýıäğñöūüş]/iu.test(raw) ||
        kkCyrillic.test(raw) || kkLatin.test(raw))) return 'kk';
  return words.some(({ raw }) => cyr.test(raw)) ? 'ru' : 'en';
}
