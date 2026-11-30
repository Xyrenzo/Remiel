// Which named place a route question starts from and which one it goes to. A wrong guess here is a confident
// wrong answer, so every doubt ends in "blocked" and the assistant refuses.
import type { AiLanguage } from '@remiel/contracts/ai-runtime';
import { foldName } from './fuzzy.ts';
import { isFeatureWord } from './gazetteer.ts';
import type { LinkedEntity, PlaceLinker } from './gazetteer.ts';
import { tokens } from './normalize.ts';
import type { AiToken } from './normalize.ts';
import type { AskKbPlace } from './types.ts';

export interface RouteEnds {
  /** Named in the question. Without it the route starts at the traveller's position. */
  readonly origin?: LinkedEntity;
  readonly destination?: LinkedEntity;
  /** The destination followed "to / до / в" or carried a dative ending, so it outranks a preset target. */
  readonly marked?: boolean;
  /** `place`: more than one reading. `origin`: a start was named that is not a known place. */
  readonly blocked?: 'place' | 'origin';
  /** One name in the text belongs to several places; a preset target can still settle the question. */
  readonly sharedName?: boolean;
  /** A name stands where the destination belongs, and it is not a known place. */
  readonly unknownDestination?: string;
  /** Some place is named in the text, or a name stands where one end belongs. */
  readonly named: boolean;
}

type Role = 'origin' | 'destination';
interface Mention { entity: LinkedEntity; first: number; last: number; role?: Role }

const set = (words: string) => new Set(words.split(' '));

const originPrepositions = set('из от from iz ot');
const destinationPrepositions = set('до к ко в во на to towards toward into till until');

// "From here", "from where we are": the start is the traveller's own position.
const hereWords = set(
  'отсюда здесь тут нас меня себя текущего текущей текущий нашего нашей нашу наш моего моей мой этого этой этот ' +
  'сюда оттуда лагеря стоянки here current my our me us this where мұннан мұнан осыдан осы бұл жерден қайдан ' +
  'осында біздің менің',
);
// Words that can follow a preposition without naming a place.
const notNames = set(
  'туда него неё нее них заката закат закату темноты темно захода вечера ночи утра обеда конца конечной конечного цели ' +
  'целевой пункта пункт точки точку места место назначения финиша дома домой машины машине машину пешком ' +
  'sunset sundown dark nightfall night evening noon morning destination target end there it them get go reach drive ' +
  'arrive be see make visit travel walk return i we you he she they the a an',
);
// Words that may stand right after a name, capitalized by a hasty typist, without being a second name.
const questionWords = set(
  'сколько как далеко расстояние маршрут дорога километров км ехать время how what far distance route drive time km ' +
  'қанша неше қалай қашықтық жол',
);
// The other side of "between me and …" is the traveller.
const selfWords = set('мной мною нами вами here me us мен біз');
// Kinds of place that may stand between a preposition and the name: "до горы …", "to the city of …".
const kindWords = set(
  'город города городу городе г село села селу селе поселок посёлок поселка посёлка поселку посёлку аул аула аулу ' +
  'урочище урочища урочищу гора горы гору горе мечеть мечети подземной подземная подземную некрополь некрополя ' +
  'некрополю комплекс комплекса комплексу самого самой самый the a an city town village of old mount nature reserve ' +
  'tract area national park',
);

// "В" and "на" also say where someone already is.
const weakPrepositions = set('в во на');
const locationCue = set('мы я сейчас находимся нахожусь находясь стоим стою ночуем находится');
const motionCue = set(
  'едем еду ехать едет поедем поехать доехать доеду доедем добраться доберемся доберёмся попасть хотим хочу идем идём ' +
  'идти собираемся выезжаем выехать отправляемся ведет ведёт буду будем будет окажемся приедем приеду прибудем ' +
  'успею успеем',
);

// Kazakh case endings after `foldName`, which also reads Latin spellings.
const kazakhDestination = /(?:ga|ge|ka|ke|na|ne)$/u;
const kazakhOrigin = /(?:dan|den|tan|ten|nan|nen)$/u;
const strictDestination = /(?:ға|ге|қа|ке)$/u;
const strictOrigin = /(?:дан|ден|тан|тен)$/u;
const towards = set('дейін дейин шейін қарай карай dein deiin deyin karai qarai');
const startingAt = set('бастап bastap');
// Everyday nouns that take the same endings as a name: "Нысанаға дейін" is "to the destination".
const kazakhInfinitive = /(?:уға|уге|юға|юге)$/u;
const kazakhCommon = /^(?:нысан|межел|мақсат|жер|пункт|орын|орнын|нүкте|үй|қала|ауыл|лагер|қонақ|жол|уақыт|сағат|таң|кеш|түн|күн|қараңғ|ертең|соң|аяғ|барар|діттеген|маршрут|жанармай|аурухана|емхана|дүкен|мұнда|осында|сонда|анда|қайда)/u;
const kazakhKind = /^(?:тау|шатқал|шатқалы|қала|қаласы|ауыл|ауылы|кент|кенті|мешіт|мешіті|қорым|қорымы|көл|көлі|мүйіс|мүйісі|шығанағы|ойпаты|соры|алаңы|нүктесі|музейі|мұражайы)(?:на|не|ға|ге|қа|ке|нан|нен|дан|ден|тан|тен)$/u;

const via = set('через мимо via through past');
const either = set('или либо or әлде немесе');
const joint = set('и and мен пен бен және');
const betweenCue = /(?<!\p{L})(?:между|between|арасы\p{L}*|аралығы\p{L}*)(?!\p{L})/iu;
// Nothing but a dash or an arrow between two names: "Актау – Бозжыра".
const pairGap = /^[\s\-–—→>]*$/u;
const cleanGap = /^[\s\-«»“”"'’()]*$/u;

const lower = (token: AiToken) => token.raw.toLowerCase();
const capitalized = (token: AiToken) => /^\p{Lu}/u.test(token.raw);
const generic = (token: AiToken) => kindWords.has(lower(token)) || isFeatureWord(token.key);

export function resolveRouteEnds(
  text: string, lang: AiLanguage, link: PlaceLinker, byId: ReadonlyMap<string, AskKbPlace>,
): RouteEnds {
  const words = tokens(text);
  const linked = link(text);
  const weak = linked.matches.filter(match => match.method === 'fuzzy' && !match.sound);
  const mentions: Mention[] = [];
  const covered = new Set<number>();

  function add(entity: LinkedEntity, role?: Role): Mention | undefined {
    const span = entity.span;
    if (!span) return undefined;
    const first = words.findIndex(word => word.start >= span[0]);
    let last = first;
    while (last + 1 < words.length && words[last + 1]!.end <= span[1]) last++;
    if (first < 0) return undefined;
    for (let i = first; i <= last; i++) covered.add(i);
    const mention = { entity, first, last, ...(role ? { role } : {}) };
    mentions.push(mention);
    return mention;
  }
  for (const match of linked.matches) {
    if (match.method !== 'context' && !(match.method === 'fuzzy' && !match.sound)) add(match);
  }

  /** A name spelled by ear among a few words of the question; an older guess at another place cancels it. */
  function hear(from: number, to: number): LinkedEntity | undefined {
    const heard = link.byEar(words.slice(from, to));
    if (!heard) return undefined;
    const [start, end] = heard.span;
    const disputed = weak.some(other => other.span && other.placeId !== heard.placeId &&
      other.span[0] < end && other.span[1] > start);
    return disputed ? undefined : { placeId: heard.placeId, method: 'fuzzy', sound: true, span: heard.span };
  }

  const gap = (i: number) => text.slice(words[i - 1]!.end, words[i]!.start);
  const isPreposition = (word: string) => originPrepositions.has(word) || destinationPrepositions.has(word);
  // "Пароль от вайфая" is not a start; "из алматы в Бозжыру" is. A capital letter or a second end tells them apart.
  let unknownOrigin: 'name' | 'word' | undefined;
  let unknownDestination: string | undefined;
  let waypoint = false;

  /** In "мы в Актау" the preposition tells where the traveller is, not where they go. */
  function statesPosition(at: number): boolean {
    if (!weakPrepositions.has(lower(words[at]!))) return false;
    const before = words.slice(Math.max(0, at - 3), at).map(lower);
    return before.some(word => locationCue.has(word)) && !before.some(word => motionCue.has(word));
  }

  for (let i = 0; i < words.length; i++) {
    const word = lower(words[i]!);
    if (via.has(word) && mentions.some(mention => mention.first > i && mention.first <= i + 3)) waypoint = true;
    if (word === 'арқылы' && mentions.some(mention => mention.last === i - 1)) waypoint = true;
    if (!isPreposition(word) || covered.has(i)) continue;
    // "из-за" and "из-под" are other prepositions.
    if (word === 'из' && /^-(?:за|под)(?!\p{L})/iu.test(text.slice(words[i]!.end))) continue;
    const role: Role = originPrepositions.has(word) || statesPosition(i) ? 'origin' : 'destination';
    let next = i + 1;
    while (next < words.length && cleanGap.test(gap(next)) && !covered.has(next) && generic(words[next]!)) next++;
    const known = mentions.find(mention => mention.first > i && mention.first <= next && !mention.role);
    if (known) {
      known.role = role;
      continue;
    }
    let end = i + 1;
    while (end < words.length && end < i + 6 && !covered.has(end) && cleanGap.test(gap(end)) &&
           !isPreposition(lower(words[end]!))) end++;
    if (end === i + 1) continue;
    const heard = hear(i + 1, end);
    // The guessed name has to start where the name is expected.
    if (heard && heard.span![0] <= words[Math.min(next, end - 1)]!.start) {
      add(heard, role);
      continue;
    }
    if (next >= end) continue;
    const name = words[next]!;
    const spoken = lower(name);
    if (hereWords.has(lower(words[i + 1]!)) || hereWords.has(spoken) || notNames.has(spoken) || /\d/u.test(spoken)) continue;
    if (role === 'origin') {
      if (unknownOrigin !== 'name') unknownOrigin = capitalized(name) ? 'name' : 'word';
    } else if (capitalized(name) && spoken.length > 2) unknownDestination = name.raw;
  }

  if (lang === 'kk') {
    // A case ending marks the end it belongs to, on the name itself or on the noun after it.
    const nameWords = new Map<string, Set<string>>();
    const written = (placeId: string) => {
      let found = nameWords.get(placeId);
      if (!found) {
        const place = byId.get(placeId);
        const names = place ? [...Object.values(place.names), ...place.aliases] : [];
        nameWords.set(placeId, found = new Set(names.flatMap(name => foldName(name ?? '').split(' '))));
      }
      return found;
    };
    const ending = (folded: string): Role | undefined =>
      kazakhOrigin.test(folded) ? 'origin' : kazakhDestination.test(folded) ? 'destination' : undefined;
    const postposition = (i: number): Role | undefined => {
      const word = words[i] && lower(words[i]!);
      return word && towards.has(word) ? 'destination' : word && startingAt.has(word) ? 'origin' : undefined;
    };
    for (const mention of mentions) {
      if (mention.role) continue;
      const own = foldName(words[mention.last]!.raw);
      const following = words[mention.last + 1];
      const kind = following && kazakhKind.test(lower(following)) ? following : undefined;
      mention.role = postposition(mention.last + (kind ? 2 : 1)) ??
        (kind ? ending(foldName(kind.raw)) : written(mention.entity.placeId).has(own) ? undefined : ending(own));
    }
    for (let i = 0; i < words.length; i++) {
      if (covered.has(i)) continue;
      const word = lower(words[i]!);
      const role = postposition(i + 1) ?? ending(foldName(word));
      if (!role) continue;
      let from = i;
      while (from > 0 && from > i - 2 && !covered.has(from - 1) && cleanGap.test(gap(from))) from--;
      const heard = hear(from, i + 1);
      if (heard && heard.span![1] === words[i]!.end) {
        const mention = add(heard, role);
        if (mention) continue;
      }
      // "Шетпе ауылынан": the ending sits on the kind of place, which was handled with the name before it.
      if (kazakhKind.test(word) || kazakhCommon.test(word) || kazakhInfinitive.test(word) || hereWords.has(word) ||
          !capitalized(words[i]!)) continue;
      if (strictOrigin.test(word) && word.length >= 6) unknownOrigin = 'name';
      else if (strictDestination.test(word) && word.length >= 6) unknownDestination = words[i]!.raw;
    }
  }

  // A second name without any marker ("между Актау и Бочирой") must not leave the first one as the destination.
  for (let from = 0; from < words.length;) {
    if (covered.has(from)) { from++; continue; }
    let to = from + 1;
    while (to < words.length && !covered.has(to) && cleanGap.test(gap(to))) to++;
    const heard = hear(from, to);
    const previous = from > 0 ? lower(words[from - 1]!) : '';
    // A word after a preposition was already tried where it stands.
    if (heard && !isPreposition(previous)) add(heard);
    from = to;
  }

  mentions.sort((a, b) => a.first - b.first);
  const startUnknown = unknownOrigin === 'name' ||
    (unknownOrigin === 'word' && mentions.some(mention => mention.role !== 'origin'));
  const named = mentions.length > 0 || startUnknown || unknownDestination !== undefined;
  const blocked = (reason: 'place' | 'origin'): RouteEnds => ({ blocked: reason, named });

  if (linked.ambiguous) return { sharedName: true, named: true };
  if (waypoint && mentions.length > 1) return blocked('place');
  const between = (a: Mention, b: Mention) => words.slice(a.last + 1, b.first).map(lower);
  if (mentions.some((mention, i) => i > 0 && between(mentions[i - 1]!, mention).some(word => either.has(word)))) {
    return blocked('place');
  }
  const origins = mentions.filter(mention => mention.role === 'origin');
  if (origins.length > 1) return blocked('place');
  const origin = origins[0];
  if (!origin && startUnknown) return blocked('origin');
  if (betweenCue.test(text) && mentions.length === 1 && !words.some(word => selfWords.has(lower(word)))) {
    return blocked('place');
  }
  const others = mentions.filter(mention => mention !== origin);
  const marked = others.filter(mention => mention.role === 'destination');
  if (marked.length > 1) return blocked('place');
  const plain = others.filter(mention => !mention.role);

  const pair = (a: Mention, b: Mention) => {
    const middle = text.slice(words[a.last]!.end, words[b.first]!.start);
    return pairGap.test(middle) || (betweenCue.test(text) && between(a, b).every(word => joint.has(word)));
  };
  /** "Актау – Алматы": a capitalized word joined to the only known name is a second name the KB does not have. */
  function strangerBeside(mention: Mention): boolean {
    const stranger = (i: number, middle: RegExp) => {
      const word = words[i];
      if (!word || covered.has(i) || !capitalized(word) || word.raw.length < 3 || generic(word)) return false;
      const spoken = lower(word);
      return middle.test(gap(i > mention.last ? i : mention.first)) && !isPreposition(spoken) &&
        !questionWords.has(spoken) && !notNames.has(spoken) && !hereWords.has(spoken);
    };
    const after = mention.last + 1;
    const before = mention.first - 1;
    const joined = /^\s*[-–—→>]+\s*$/u;
    return (after < words.length && !covered.has(after) && capitalized(words[after]!) &&
      stranger(after, /^[\s\-–—→>]*$/u)) || (before >= 0 && stranger(before, joined));
  }
  let start = origin;
  let destination = marked[0];
  if (destination) {
    if (!start && plain.length) {
      // "Актау – Бозжыраға": the name right before the destination is the start. Anything else is unclear.
      if (plain.length > 1 || !pair(plain[0]!, destination)) return blocked('place');
      start = plain[0];
    }
  } else if (!unknownDestination) {
    const listed = plain.some((mention, i) => i > 0 && !betweenCue.test(text) &&
      between(plain[i - 1]!, mention).every(word => joint.has(word)) && between(plain[i - 1]!, mention).length);
    if (listed) return blocked('place');
    destination = plain.at(-1);
    if (destination && !origin && strangerBeside(destination)) return blocked('place');
    if (!start && plain.length > 1) {
      if (plain.length > 2 || !pair(plain[0]!, plain[1]!)) return blocked('place');
      start = plain[0];
    }
  }
  return {
    ...(start ? { origin: start.entity } : {}),
    ...(destination ? { destination: destination.entity, marked: destination.role === 'destination' } : {}),
    ...(!destination && unknownDestination ? { unknownDestination } : {}),
    named,
  };
}
