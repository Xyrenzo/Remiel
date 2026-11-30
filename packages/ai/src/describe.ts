// A `description` field answers "what is this place". It does not answer every question that names the place,
// so the intent holds only when each remaining word is generic identification wording, is said by that
// description itself, or asks for an attribute that this description states (shape, kind of structure, coast,
// elevation, members of a series). Anything else (menu, height, builder, visitors, weather) stays unanswered.
import { settlementNoun, sharesRegionName } from './gazetteer.ts';
import { stem, stemVariants, tokens } from './normalize.ts';
import type { AskKbPlace } from './types.ts';

// A trailing * matches by prefix; other entries match the word or one of its inflected readings.
const vocabulary = [
  // English question frame
  'what what\'s which kind type sort a an the is are was be been of in on at for to as by with and or it its this that',
  'there here me us you can could would please how do does did tell about know describe* description',
  'call* mean* name* classif* mapped marked listed labelled labeled tagged designated recorded shown record* known famous',
  'remain* left locat* situated found overlook* consist* include* contain* made see seen look* has have according say* says give* indicat*',
  'openstreetmap osm map maps data base entry poi object feature place site location landmark attraction',
  'population resident* inhabitant* people person living live many number list lists figure* count total',
  // English feature nouns
  'mountain mount peak hill gorge canyon valley salt flat marsh lake bay inlet cape depression plateau tract',
  'reserve nature natural state sanctuary zone protected museum local history historical cultural lore memorial',
  'fort fortress ruin* ruined mosque underground rock cut necropolis cemetery burial ground sacred holy complex',
  'viewpoint view observation point deck settlement village town city',
  // Russian
  'что это за такое такой такая какой какая какое какие каков* как чем чего из тип* вид объект* место местности',
  'является являются представляет собой есть находится находятся расположен* имеется входит входят состоит',
  'обозначен* обозначают отмечен* отмечают указан* значится показан* называ* зовут классифиц* записан* числится',
  'расскаж* опиши* описан* известн* знаменит* интересн* посмотреть увидеть видно остал* сохранил* открывается вид*',
  'о об про на в во у по к с со и или а ли же мне нам вы он она оно они его ее их такие эт* там тут здесь карт* осм данн* согласно',
  'населени* насел* жител* жива* живет живут прожива* человек* людей народу численност* сколько смотр* открывает*',
  'гора горы гору вершин* пик ущель* каньон* долин* солончак* соленый сор впадин* озер* залив* бухт* мыс* плато урочищ*',
  'заповедник* заказник* природн* государственн* зона музе* краеведческ* историч* мемориальн* форт* крепост* укреплен*',
  'руин* развалин* мечет* подземн* скальн* некропол* кладбищ* святыня святое комплекс* достопримечательност* площадк* смотров*',
  'селени* село поселок посёлок город* аул пункт населенный',
  // Topic-free request words
  'give some any anything something more info information detail* overview exactly briefly please share learn curious',
  'пожалуйста кратко вкратце коротко подробнее поподробнее вообще информаци* сведени* справк* объясни* поделись поделитесь',
  'знаешь знаете скажи скажете скажешь дай дайте интересует насчет насчёт ней нем нём ним мной',
  'ты себя горе нибудь беріңізші special особенн* ерекше*',
  'білесің білесіз білетініңді мәлімет* ақпарат* мағлұмат* анықтама* толық толығырақ қысқаша жөнінде жайында',
  'put puts label labels written reported stated notable remarkable примечательн* какого какому каком каким какими какую каких заявлен*',
  'қайсы тұр жазыл* дейді кентін* кенті кентте',
  // Saying where in the region a place is adds nothing to the question; the bare region name never links a town here.
  'mangystau mangistau region oblast мангистау* мангышлак* област* регион* маңғыстау* облыс*',
  'әңгімеле* бер берсеңіз өзі',
  // History and sights are what a description holds
  'history historical historic interesting interest sight* visit* история истори* интересного интересное историческ* тарих* қызық* кім болған',
  // Kazakh
  'бұл ол осы сол деген дегеніміз не нені неге ненің неден немен несі несімен қандай қай қалай қанша неше бар ма ме ба бе па пе',
  'туралы жайлы бойынша деп де да те та мен және немесе үшін онда мұнда сонда маған бізге картада карта* дерек* дерег* осм',
  'айт* берші беріңіз сипатта* баянда* түсіндір* белгілен* көрсетіл* көрсетілген аталады атала* саналады танымал атақты белгілі',
  'орналасқан тұрады тұрған кіреді қалған сақталған көрінеді көруге болады',
  'халқы халық* тұрғын* адам саны тұратын өмір сүреді',
  'тау тауы шың шыңы шатқал* каньон* аңғар* сор соры ойпат* көл* шығанақ* мүйіс* үстірт* алқап* қорық* қорықша* табиғи мемлекеттік',
  'мұражай* өлкетану* тарихи бекініс* қамал* қиранды* мешіт* жер асты жартас* қорым* зират* киелі кешен* орны орын жер нысан*',
  'алаң* шолу нүкте* елді мекен ауыл* қала* кент',
].join(' ').split(' ');

// Word keys are transliterated, so vocabulary is matched within one script: English "deep" must not
// pass as the Kazakh particle "деп".
const cyrillic = /\p{Script=Cyrillic}/u;
const scripts = [0, 1].map(() => ({ exact: new Set<string>(), prefixes: [] as string[] }));
const scriptOf = (word: string) => scripts[cyrillic.test(word) ? 1 : 0]!;
for (const entry of vocabulary) {
  const isPrefix = entry.endsWith('*');
  for (const { raw, key } of tokens(entry)) {
    if (!isPrefix) scriptOf(raw).exact.add(key);
    else {
      scriptOf(raw).prefixes.push(key);
      // Kazakh voices a final п or қ before a vowel: алқап → алқабы, қорық → қорығы.
      if (/[пқ]\*$/u.test(entry)) scriptOf(raw).prefixes.push(key.slice(0, -1) + (key.endsWith('p') ? 'b' : 'g'));
    }
  }
}

function generic(raw: string, key: string): boolean {
  const { exact, prefixes } = scriptOf(raw);
  return [...stemVariants(key)].some(value => exact.has(value)) || prefixes.some(prefix => key.startsWith(prefix));
}

// Request wording whose words are not topic-free on their own ("келеді" alone could ask how many people come),
// so each is dropped only as a whole phrase.
const frames: readonly RegExp[] = [
  // "Who was Beket-Ata" asks what the record says about the name.
  /(?<!\p{L})(?:who\s+(?:was|were)|кто\s+(?:такой|такая|такие|был|была)|what\s+(?:can\s+(?:i|we)\s+see|is\s+.{0,40}?known\s+for))(?!\p{L})/giu,
  /what(?:['’]s| is)\s+(?:the\s+)?like(?!\p{L})/giu,
  /(?<!\p{L})i(?:['’]d|\s+would)?\s+(?:like|want)\s+to\s+(?:know|learn|hear)(?!\p{L})/giu,
  /(?<!\p{L})(?:i['’]m|i\s+am)\s+curious(?!\p{L})/giu,
  /(?<!\p{L})(?:fill\s+(?:me|us)\s+in|(?:what\s+)?should\s+i\s+know|is\s+there)(?!\p{L})/giu,
  /(?<!\p{L})(?:мне\s+)?(?:хочу|хочется|хотел(?:а)?\s+бы|хотелось\s+бы|интересно)\s+(?:узнать|знать)(?!\p{L})/giu,
  /(?<!\p{L})(?:что\s+можешь\s+рассказать|что\s+можете\s+рассказать|есть\s+(?:ли\s+)?(?:какая-нибудь|какие-нибудь|какие-то)?|можно\s+(?:по)?подробнее|просвети(?:те)?)(?!\p{L})/giu,
  /(?<!\p{L})нуж(?:на|ны|но)\s+(?=информаци|сведени|справк)/giu,
  /(?<!\p{L})(?:білгім\s+кел(?:еді|іп\s+тұр)|(?:бере|айта|дей)\s+алас(?:ың|ыз)(?:\s+ба)?)(?!\p{L})/giu,
  /(?<=(?:ақпарат|мәлімет|мағлұмат)\s+)керек(?!\p{L})/giu,
];

// A question may ask for one particular attribute. Its words count as understood only when the linked
// description states that attribute, so "what shape" is answered for ball-shaped rocks and for nothing else.
type Attribute = {
  /** Tested against the English description, the reference text of every language version. */
  readonly stated: RegExp;
  /** The words this attribute explains; they are removed from the question. */
  readonly words: RegExp;
  /** The question must also contain this wording. */
  readonly asked?: RegExp;
};
const wholeWords = (pattern: string) => new RegExp(`(?<!\\p{L})(?:${pattern})(?!\\p{L})`, 'giu');
const attributes: readonly Attribute[] = [
  { // Kind of landform.
    stated: /\b(?:gorge|canyon|depression|valley|salt flat|sor|cape|bay|inlet|mountain|peak|plateau|tract|landslide|scree|water body|lake)\b/iu,
    words: wholeWords(String.raw`форм(?:а|у|ы|е|ой)\s+рельефа|landforms?|terrain|geographic(?:al)?|рельеф\p{L}*|ландшафт\p{L}*|географическ\p{L}*|жер\s+бедері\p{L}*`),
  },
  { // Kind of structure.
    stated: /\b(?:mosque|fort|museum|necropolis|ruins)\b/iu,
    words: wholeWords(String.raw`buildings?|structures?|сооружени\p{L}*|строени\p{L}*|здани\p{L}*|постройк\p{L}*|құрылыс(?:ы|тар\p{L}*)?|ғимарат\p{L}*`),
  },
  { // Shape.
    stated: /shaped?\b/iu,
    words: wholeWords(String.raw`shapes?|shaped|look(?:s)?\s+like|форм(?:а|ы|у|ой|е)|пішін\p{L}*|тәрізді`),
  },
  { // What the rocks are like.
    // Plural only: a "rock-cut" mosque says nothing about rocks as a sight.
    stated: /\b(?:rocks|stones|boulders)\b/iu,
    words: wholeWords(String.raw`rocks|stones?|boulders?|камн(?:и|ей|ям|ями|ях)|камень|тас(?:тар(?:ы|дың|ының)?)?`),
  },
  { // Which sea or coast.
    // "132 m below sea level" names no sea.
    stated: /\b(?:coast|shore|Caspian)\b|\bsea\b(?![\s-]+level)/u,
    words: wholeWords(String.raw`sea(?![\s-]+level)|seas|coast|coastline|shore|seaside|(?<!уровня\s)мор(?:е|я|ю|ем)|` +
      String.raw`берег(?:у|а|е|ом)?|побережь\p{L}*|теңіз(?:і|ге|де|дің|інің|інде|іне)?(?!\p{L}*\s+деңгей)|` +
      String.raw`жаға(?:сы|сында|сына|да|лауы\p{L}*)?`),
  },
  { // What sets it apart.
    stated: /shaped|rock-cut|underground|below sea level|serial property/iu,
    words: wholeWords(String.raw`unusual|unique|distinctive|необычн\p{L}*|уникальн\p{L}*|ерекшелі\p{L}*`),
  },
  { // Height relative to sea level.
    stated: /\d\s*(?:m|metres|meters)\s+(?:below|above)\s+sea\s+level/iu,
    asked: /sea[\s-]+level|уровн\p{L}*\s+моря|теңіз\s+деңгей|(?<!\p{L})(?:elevation|altitude)(?!\p{L})/iu,
    words: wholeWords(String.raw`far|much|many(?=\s+met)|deep|low|lies|lie|sits|met(?:re|er)s?|below|above|under|sea|level|elevation|altitude|` +
      String.raw`(?:на\s+)?сколько(?=\s+(?:метр|(?:\p{L}+\s+){0,2}(?:ниже|выше)))|метр\p{L}*|ниже|выше|уровн\p{L}*|моря|` +
      String.raw`высот\p{L}*|отметк\p{L}*|лежит|теңіз|деңгей\p{L}*|(?:қанша|неше)(?=\s+метр)|төмен\p{L}*|биік\p{L}*|жоғары|жатыр`),
  },
];

// "Which sites are in the series?" asks for the members that the description of a serial property lists.
// The wording may mention the UNESCO list, which on its own would ask for the heritage status.
const membersAsked = new RegExp([
  String.raw`(?<!\p{L})(?:which|what)\s+(?:\p{L}+\s+)?(?:sites|places|mosques|shrines|monuments|components)(?!\p{L})`,
  String.raw`(?<!\p{L})what\s+(?:is|are)\s+(?:included|listed)\s+in(?!\p{L})`,
  String.raw`(?<!\p{L})what\s+makes\s+up(?!\p{L})`,
  String.raw`(?<!\p{L})what\s+does\s+.*?(?<!\p{L})(?:include|comprise|consist\s+of)(?!\p{L})`,
  String.raw`(?<!\p{L})как(?:ие|ие\s+именно)\s+(?:\p{L}+\s+)?(?:места|объекты|мечети|святыни|памятники|компоненты)(?!\p{L})`,
  String.raw`(?<!\p{L})что\s+(?:входит|включа\p{L}*)(?!\p{L})`,
  String.raw`(?<!\p{L})из\s+(?:чего|каких\s+\p{L}+)\s+состоит(?!\p{L})`,
  String.raw`(?<!\p{L})қайсы(?:лар\p{L}*)?\s*$`,
  String.raw`(?<!\p{L})қандай\s+(?:\p{L}+\s+)?(?:орындар|нысандар|мешіттер|ескерткіштер)\p{L}*`,
  String.raw`(?<!\p{L})неден\s+тұрады(?!\p{L})`,
].join('|'), 'iu');
const listsMembers = /serial property|consists of|consisting of/iu;
const memberWords = wholeWords(String.raw`how\s+many\s+(?:sites|places|components)|make(?:s)?\s+up|сколько\s+(?:мест|объектов)|(?:қанша|неше)\s+(?:орын|нысан)\p{L}*|` +
  String.raw`sites|places|shrines|monuments|components|series|serial|list|unesco|part|property|belongs?|` +
  String.raw`мест(?:а|о)?|объекты|святыни|памятники|компоненты|сери(?:я|ю|и|й)|спис(?:ок|ке|ка|ки)|юнеско|` +
  String.raw`орындар\p{L}*|нысандар\p{L}*|тізбе\p{L}*|тізім\p{L}*`);

/** True when the clause asks for the members of a serial property and every linked place is one. */
export function asksMembers(text: string, places: readonly AskKbPlace[]): boolean {
  return membersAsked.test(text.trim().replace(/[?.!\s]+$/u, '')) &&
    places.length > 0 && places.every(place => listsMembers.test(place.fields['description']?.text.en ?? ''));
}

// "Where is it" is answered only by a description that states a location. The English text is the reference;
// every language version of a KB field says the same thing.
const whereWord = /(?<!\p{L})(?:where(?:['’]s)?|location|где|местоположени\p{L}*|қайда)(?!\p{L})/giu;
const statedLocation = /\bnear (?:the )?\p{Lu}|\b(?:in|of) (?:the )?(?:Mangystau|Aktau)|\bDistrict\b|\bpeninsula\b|\bcoast\b/u;

// Nouns that turn a name into a different object: the Ustyurt reserve is not the Ustyurt plateau, and a
// museum named after a person is not the town. The linked record must itself say it is such a thing.
const identities: readonly RegExp[] = [
  /(?<!\p{L})(?:reserve|sanctuary|заповедн|заказник|қорық)/iu,
  /(?<!\p{L})(?:museum|музе|мұражай)/iu,
  /(?<!\p{L})(?:viewpoint|observation|смотров|шолу)/iu,
  // Whole forms only: "қалай" (how) starts like "қала" (town).
  /(?<!\p{L})(?:village|town|city|settlement|сел(?:о|а|е|у|ом)|пос[её]л(?:ок|ка|ке|ку|ком)|город(?:а|е|у|ом)?|аул(?:а|е|у|ом)?|ауыл(?:ы|ының|да|ында)?|қала(?:сы|сының|да|сында|ның)?|елді\s+мекен\p{L}*)(?!\p{L})/iu,
];

// The only count a description holds is a settlement's population. "The number of X" and "how many mosques"
// ask for something else.
const countWord = /(?<!\p{L})(?:number|how\s+many|count|figure|сколько|числ[оа]|количеств\p{L}*|қанша|неше|саны)(?!\p{L})/iu;
const peopleWord = /(?<!\p{L})(?:population|people|residents?|inhabitants?|живут|жител\p{L}*|населени\p{L}*|человек|людей|народу|халқы\p{L}*|халық\p{L}*|тұрғын\p{L}*|адам\p{L}*)(?!\p{L})/iu;
const statedPopulation = /population/iu;

/** `rest` is the clause with every linked place name blanked out. */
export function asksDescription(rest: string, place: AskKbPlace): boolean {
  const description = place.fields['description'];
  if (!description) return false;
  const own = [...Object.values(description.text), ...Object.values(place.names), ...place.aliases];
  const record = own.join(' ');
  if (identities.some(noun => noun.test(rest) && !noun.test(record) &&
      !(place.type === 'settlement' && noun === identities[3]))) return false;
  // A bare region name is not a question about the town that carries it.
  if (sharesRegionName(place) && !settlementNoun.test(rest)) return false;
  const said = new Set(own.flatMap(text => tokens(text ?? '').filter(word => word.key.length >= 4).map(word => stem(word.key))));
  const reference = description.text.en ?? '';
  let asked = frames.reduce((text, frame) => text.replace(frame, ' '), rest);
  if (asksMembers(rest, [place])) asked = asked.replace(memberWords, ' ');
  asked = attributes.reduce((text, attribute) =>
    attribute.stated.test(reference) && (attribute.asked?.test(rest) ?? true) ? text.replace(attribute.words, ' ') : text, asked);
  if (countWord.test(asked) && !(peopleWord.test(asked) && statedPopulation.test(reference))) return false;
  if (asked.search(whereWord) !== -1) {
    if (!statedLocation.test(reference)) return false;
    asked = asked.replace(whereWord, ' ');
  }
  return tokens(asked).every(({ raw, key }) => !key || generic(raw, key) || said.has(stem(key)));
}
