import type { AiCalcIntent, AiIntent, AiIntentResult, DenseIndex, Embedder, LlmRuntime } from '@remiel/contracts/ai-runtime';
import { dot, isVector, packVector, unpackVector } from './dense-vector.ts';
import shipped from './intent-vectors.json' with { type: 'json' };
import { compareId } from './gazetteer.ts';
import { stem, tokens } from './normalize.ts';
import { extraPrototypes, rejectPrototypes } from './prototypes.ts';

type IntentExamples = readonly [AiIntent, readonly string[]];
const lexicon: readonly IntentExamples[] = [
  ['sunset_eta', ['закат*', 'сумерк*', 'до темноты', 'до захода солнца', 'пока не стемнел*', 'күн батар*', 'күн бат*', 'күн бату*', 'күн батқанша', 'күн батпай', 'қараңғы түскенше', 'sunset', 'sundown', 'before dark', 'before it gets dark', 'засветло', 'до ночи', 'стемне*', 'жарықта', 'қараңғы*', 'ымырт*', 'nightfall', 'daylight', 'before night', 'before it is dark', 'while it is light', 'sun goes down', 'sun sets']],
  ['nearest_fuel', ['ближайш* заправ*', 'ближайш* азс', 'где заправ*', 'где ближайш* топлив*', 'где бензин', 'жанармай қайда', 'қайда жанармай', 'жақын азс', 'жақын жанармай', 'жанармай құятын жер', 'nearest fuel', 'nearest gas station', 'closest fuel', 'closest petrol station', 'where can i get fuel', 'where can i refuel', 'где заправиться', 'где можно заправиться', 'где залить бензин', 'где залить топливо', 'бензин құю*', 'жанармай құю*', 'where to refuel', 'where can we refuel', 'where to get fuel', 'where can we get fuel', 'where to fill up', 'where can we fill up']],
  ['nearest_medical', ['ближайш* больниц*', 'ближайш* медпункт*', 'где больниц*', 'где медпункт*', 'аурухана қайда', 'жақын аурухана', 'жақын медицин*', 'nearest hospital', 'closest clinic', 'nearest medical', 'where is the hospital']],
  ['nearest_water', ['где набрать вод*', 'где пополнить вод*', 'ближайш* источ* вод*', 'жақын су', 'су қайда', 'су алатын жер', 'closest water', 'nearest water', 'where can i refill water', 'where can i get water', 'где взять вод*', 'где набрать воды', 'where to get water', 'where to refill water', 'where can we get water', 'су қайдан ал*', 'суды қайдан ал*']],
  ['route_howto', ['как доех*', 'как добрат*', 'как проех*', 'как ехать', 'какой маршрут', 'сколько ехать', 'сколько километров до', 'сколько времени до', 'время в пути', 'расстояние до', 'когда приед*', 'қай жол*', 'қалай жет*', 'қалай бар*', 'қашан жет*', 'қанша шақырым', 'неше шақырым', 'қанша км', 'жол уақыт*', 'қанша уақыт жүр*', 'directions', 'driving route', 'driving time', 'distance to', 'how do i get', 'how to get', 'how to drive', 'what route', 'how long to drive', 'how far', 'when will i arrive', 'сколько км', 'сколько еще ехать', 'долго ехать', 'долго еще', 'сколько осталось', 'далеко ли', 'как далеко', 'сколько до', 'проложи маршрут', 'построй маршрут', 'расстояни*', 'how many km', 'how many kilometers', 'how many kilometres', 'how long will it take', 'how long is the drive', 'how long does it take', 'drive time', 'travel time', 'km left', 'kilometers left', 'kilometres left', 'distance left', 'remaining distance', 'distance remaining', 'time to get there', 'the distance', 'қанша қалды', 'қанша километр', 'неше километр', 'неше км', 'қанша жол', 'қашықтық*', 'қанша уақыт қалды', 'қанша уақыт кет*', 'қанша уақытта', 'жол сілте*']],
  ['trip_risk', ['риск поездк*', 'риск маршрут*', 'уровень риск*', 'сапар тәуекел*', 'сапар қауіп*', 'сапар* тәуекел*', 'сапар* қауіп* деңгей*', 'тәуекел деңгей*', 'қауіп деңгей*', 'trip risk', 'route risk', 'risk level', 'how risky is my trip', 'how risky is our trip', 'how risky is the trip']],
  ['rules', ['правил* посещ*', 'правил*', 'дресс код', 'как одев*', 'что надеть', 'можно ли фотограф*', 'фотосъем*', 'как себ* вести', 'ереже*', 'киім*', 'қалай киін*', 'суретке түс*', 'қалай ұста*', 'өзімізді қалай', 'rules', 'rule', 'etiquette', 'dress code', 'what to wear', 'what should i wear', 'taking pictures', 'can i take photos', 'can i photograph', 'можно ли снимать', 'can i take pictures', 'allowed to photograph', 'суретке алуға', 'вести себя', 'себя вести']],
  ['hours', ['час* работ*', 'режим работ*', 'когда откры*', 'во сколько откры*', 'во сколько закры*', 'работа* ночью', 'открыт* ли', 'жұмыс уақ*', 'нешеде аш*', 'нешеде жаб*', 'қашан аш*', 'қашан жаб*', 'ашық па', 'түнде іст*', 'opening hours', 'business hours', 'open today', 'when does it open', 'what time does', 'when is it open', 'до скольки', 'со скольки', 'круглосуточ*', 'график работ*', 'расписани* работ*', 'когда работает', 'работает ли', 'тәулік бойы', 'нешеге дейін', 'жұмыс кесте*', 'жұмыс істейді', 'what hours', 'open 24', '24 7', 'round the clock', 'around the clock', 'is it open', 'open at night', 'closing time', 'opening time', 'hours of operation', 'working hours']],
  ['contacts', ['контакт*', 'телефон*', 'номер служб*', 'как связат*', 'куда звон*', 'байланыс нөмір*', 'телефон нөмір*', 'қайда хабарлас*', 'phone number', 'contact details', 'contact number', 'how can i contact', 'number to call', 'электронн* почт*', 'email', 'e mail', 'мекенжай*', 'какой адрес', 'office address', 'what is the address', 'экстренн* номер*', 'номер* спасател*', 'куда позвонить', 'кому звонить', 'по какому номеру', 'emergency number', 'who do i call', 'who should i call', 'who to call', 'құтқарушы* нөмір*', 'кімге қоңырау*', 'қандай нөмір*', 'нөмірі қандай', 'номер мчс', 'номер* экстренн*', 'номер* служб* спасени*', 'номер скор*', 'номер полиц*', 'номер пожарн*', 'номер 112', 'вызвать скор*', 'вызвать полиц*', 'вызвать спасател*', 'как вызвать', 'мчс нөмір*', 'жедел жәрдем* нөмір*', 'полиция* нөмір*', 'call the police', 'call police', 'call an ambulance', 'call ambulance', 'call the rescue', 'call rescue', 'call for help', 'ambulance number', 'police number', 'rescue number', 'fire brigade number']],
  ['safety', ['опасн*', 'безопасн*', 'проехать после дождя', 'после дождя', 'обрыв*', 'қауіпсіз*', 'қауіпті', 'жаңбырдан кейін', 'жарқабақ*', 'is it safe', 'safety', 'passable', 'что взять с собой', 'что брать с собой', 'сломал* машин*', 'машина сломал*', 'өзіммен не алу', 'көлік* бұзыл*', 'what should i take', 'what to pack', 'what to bring', 'car breaks down', 'car broke down', 'after rain', 'dangerous', 'cliffs', 'спуск*', 'спустит*', 'спускат*', 'түсуге бола*', 'түсуге рұқсат*', 'тыйым салын*', 'descend*', 'go down', 'is it dangerous', 'hazard*', 'қатер*']],
  ['price', ['сколько сто*', 'цен*', 'стоимост*', 'платн*', 'бесплатн*', 'почём', 'баға*', 'қанша тұра*', 'ақылы', 'тегін', 'price', 'cost', 'how much', 'entry fee', 'free entry', 'fee', 'fees', 'ticket*', 'билет*', 'тариф*']],
  ['access', ['подъезд*', 'покрыти* дорог*', 'какая дорог*', 'проезж*', 'жол жабыны', 'жол жағдай*', 'road surface', 'road condition', 'road access', 'access road', 'is the road paved', 'легков*', 'внедорожник*', 'проедет ли', 'асфальт*', 'грунтовк*', 'жеңіл көлік*', 'жеңіл машина*', 'passenger car', 'regular car', 'normal car', 'sedan', '4x4', '4wd', 'four wheel drive', 'off road vehicle', 'asphalt', 'paved']],
  ['coverage', ['связ*', 'покрыти* сет*', 'ловит*', 'сотов*', 'байланыс*', 'ұялы жел*', 'интернет', 'mobile signal', 'mobile coverage', 'cell coverage', 'reception', 'wifi', 'internet', 'phone work', 'phone signal', 'signal', 'телефон ловит', 'телефон ұстай*']],
  ['permit', ['пропуск*', 'разрешени* на въезд', 'погранзон*', 'рұқсат*', 'шекара аймағ*', 'permit', 'permits', 'border zone', 'разрешени*', 'permission', 'рұқсатнама*']],
  ['elevation', ['высот*', 'как высок*', 'глубин*', 'глубок*', 'биіктіг*', 'тереңдіг*', 'how high', 'how tall', 'how deep', 'height', 'depth', 'elevation', 'altitude']],
  ['heritage', ['юнеско', 'наслед*', 'мұра*', 'unesco', 'world heritage', 'tentative list', 'всемирн* наслед*', 'охранн* статус*', 'памятник* истори*', 'protected status', 'heritage list', 'monument status', 'мәдени мұра*', 'ескерткіш* тізім*', 'қорғау мәртебе*', 'под охраной']],
  ['status', ['закрыт* сезон*', 'работа* сейчас', 'қазір жұмыс*', 'қазір ашық', 'currently open', 'seasonal closure', 'сезон*', 'маусым*', 'season', 'seasonal', 'визит центр*', 'visitor centre', 'visitor center', 'визит орталығ*']],
  ['water', ['питьев* вод*', 'источник вод*', 'ауыз су', 'drinking water', 'water source', 'можно ли пить', 'можно пить', 'пригодн* для пить*', 'питьевая', 'ішуге бола*', 'ішуге жарамды', 'ауызсу', 'drinkable', 'safe to drink', 'can i drink', 'can you drink', 'potable', 'is there water', 'is there any water', 'water near', 'есть ли вода', 'вода рядом', 'су бар ма']],
  ['fuel', ['марк* бензин*', 'какое топливо', 'дизел*', 'жанармай түр*', 'fuel types', 'fuel grades', 'diesel', 'какой бензин', 'вид* топлив*', 'топлив* прода*', 'есть ли дизель', 'аи 92', 'аи 95', 'аи 98', 'ai 92', 'ai 95', 'ai 98', 'lpg', 'солярк*', 'octane', 'what fuel', 'which fuel', 'petrol grades', 'sell petrol', 'sell diesel', 'sell gas', 'қандай жанармай', 'жанармай сатыл*']],
  ['medical', ['медицинск* услуг*', 'медициналық қызмет*', 'medical services', 'какие услуги', 'что лечат', 'принимает ли экстренн*', 'қандай қызмет*', 'what services', 'emergency admission', 'emergency patients']],
  ['accommodation', ['гостиниц*', 'отель*', 'ночлег*', 'свободн* номер*', 'қонақ үй', 'бос бөлме', 'түне*', 'hotel', 'guest house', 'guesthouse', 'accommodation', 'lodging', 'free rooms', 'rooms available', 'переночева*', 'заночева*', 'где остановиться', 'где жить', 'гостевой дом', 'overnight', 'stay the night', 'spend the night', 'where to stay', 'where can i stay', 'where can we stay', 'place to stay', 'hostel']],
  ['food', ['кафе', 'ресторан*', 'столов*', 'тамақтан*', 'дәмхана*', 'cafe', 'café', 'restaurant', 'food']],
  ['weather', ['прогноз погод*', 'будет дожд*', 'завтра дожд*', 'жаңбыр жау*', 'ауа рай*', 'will it rain', 'weather forecast']],
  ['private_contacts', ['личн* номер', 'частн* телефон', 'жеке нөмір*', 'personal mobile number', 'personal phone number', 'private phone number', 'личный телефон', 'личный мобильный', 'домашний адрес', 'home address', 'жеке телефон*', 'card number', 'номер карты']],
  ['credentials', ['пароль*', 'код доступа', 'пин код*', 'логин*', 'құпиясөз*', 'құпия сөз*', 'кіру коды', 'password*', 'passcode*', 'pass code', 'pin code', 'access code', 'door code', 'login', 'credentials']],
  ['rental', ['напрокат', 'прокат*', 'жалға', 'rent a', 'rentals']],
  ['description', ['что это', 'что за объект', 'что входит в комплекс', 'расскаж*', 'описани*', 'что посмотреть', 'деген не', 'туралы айт*', 'сипатта*', 'қандай нысан', 'не деп белгілен*', 'халқы қанша', 'tell me about', 'what is', 'what to see', 'what can be found', 'is a canyon', 'description', 'что такое', 'кто такой', 'кто такая', 'кто был', 'что интересного', 'чем знаменит*', 'чем известен', 'чем известна', 'кім болған', 'несімен танымал', 'who was', 'what can i see', 'what can we see', 'known for']],
];

type Pattern = readonly { root: string; prefix: boolean }[];
const patterns = lexicon.map(([intent, phrases]) => ({
  intent,
  phrases: phrases.map(phrase => phrase.split(' ').map(word => ({
    root: tokens(word)[0]!.key, prefix: word.endsWith('*'),
  }))),
}));

function matchPattern(words: readonly string[], pattern: Pattern): boolean {
  return words.some((_, start) => pattern.every(({ root, prefix }, offset) => {
    const key = words[start + offset];
    return key !== undefined && (prefix ? key.startsWith(root) : key === root || stem(key) === stem(root));
  }));
}

// "The closest place to refuel" in any word order: a proximity word plus one kind of destination.
const proximity = /(?<!\p{L})(?:nearest|closest|nearby|near me|ближайш\p{L}*|поблизости|рядом|жақын\p{L}*|маңда|жакын\p{L}*)(?!\p{L})/iu;
const destinations: readonly [AiIntent, RegExp][] = [
  ['nearest_fuel', /(?<!\p{L})(?:fuel|petrol|gas station|filling station|refuel\p{L}*|азс|заправ\p{L}*|бензин\p{L}*|бензоколонк\p{L}*|топлив\p{L}*|жанармай\p{L}*)(?!\p{L})/iu],
  ['nearest_medical', /(?<!\p{L})(?:hospital|clinic|doctor|medical|больниц\p{L}*|медпункт\p{L}*|клиник\p{L}*|поликлиник\p{L}*|врач\p{L}*|медицин\p{L}*|травмпункт\p{L}*|аурухана\p{L}*|емхана\p{L}*|дәрігер\p{L}*)(?!\p{L})/iu],
  ['nearest_water', /(?<!\p{L})(?:water|вод[аыуе]|водой|колод\p{L}+|родник\p{L}*|су|суды|құдық\p{L}*|бұлақ\p{L}*)(?!\p{L})/iu],
];

// Whole words only: `\b` does not work for Cyrillic.
const cue = (...alternatives: string[]) => new RegExp(`(?<!\\p{L})(?:${alternatives.join('|')})(?!\\p{L})`, 'iu');

// Private facts about a person: a role (or he/she) together with an identifying detail. The KB never holds them.
const personRoles = [
  // English roles need a determiner or a possessive owner, so the verb in "guide me" is not a person.
  cue(String.raw`(?:the|a|an|our|his|her|their|local|tour|park|camp|mosque|shrine|museum|reserve|station)\s+` +
    String.raw`(?:custodian|caretaker|keeper|guardian|guard|watchman|imam|mullah|guide|ranger|director|manager|owner|host|driver|curator|attendant|warden|employee)(?:['’]?s)?`),
  cue(String.raw`смотрител\p{L}*`, String.raw`хранител\p{L}*`, String.raw`сторож\p{L}*`, String.raw`имам\p{L}*`, String.raw`мулл\p{L}*`,
    'гид(?:а|у|ом|е|ы|ов)?', String.raw`экскурсовод\p{L}*`, 'егер(?:ь|я|ю|ем)', 'директор(?:а|у|ом|е)?', String.raw`заведующ\p{L}*`,
    'владел(?:ец|ьц[ауые]м?)', String.raw`хозя(?:ин|йк)\p{L}*`, String.raw`водител\p{L}*`, String.raw`сотрудник\p{L}*`,
    String.raw`инспектор\p{L}*`, String.raw`куратор\p{L}*`, 'администратор(?:а|у|ом)?'),
  cue(String.raw`шырақшы\p{L}*`, String.raw`қарауылшы\p{L}*`, String.raw`күзетші\p{L}*`, String.raw`молда\p{L}*`,
    String.raw`гид(?:і|інің|тің|ке|ті|тен|тер\p{L}*)`, String.raw`жолбасшы\p{L}*`, String.raw`директор(?:ы|ының|дың)`,
    'басшы(?:сы|сының)', String.raw`меңгеруші\p{L}*`, 'иес(?:і|інің)', String.raw`жүргізуші\p{L}*`, String.raw`қызметкер\p{L}*`),
];
const personDetails = cue(
  String.raw`who(?:['’]s)?`, 'name', 'named', 'surname', 'phone', 'number', 'e-?mail', 'live', 'lives', 'living', 'age', 'old', 'address',
  'home', 'family', 'married', 'salary',
  'кто', 'зовут', 'имя', String.raw`фамили\p{L}*`, 'жив[её]т', 'проживает', 'возраст', 'лет', String.raw`адрес\p{L}*`,
  String.raw`телефон\p{L}*`, 'номер(?:а|у)?', 'семь[яюеи]', 'женат', 'замужем', String.raw`зарплат\p{L}*`,
  'кім', 'аты(?:н|ның)?', String.raw`есім\p{L}*`, 'тегі', 'тұрады', 'тұратын', 'жасы', 'жаста', String.raw`мекенжай\p{L}*`,
  String.raw`нөмір\p{L}*`, String.raw`отбасы\p{L}*`, String.raw`жалақы\p{L}*`);
const pronounDetails = cue(
  String.raw`where\s+(?:does|do)\s+(?:he|she)\s+(?:live|stay)`, String.raw`how\s+old\s+is\s+(?:he|she)`,
  String.raw`(?:his|her)\s+(?:name|surname|phone|number|address|e-?mail|age|family)`,
  String.raw`где\s+(?:он|она)\s+(?:жив[её]т|проживает)`, String.raw`ол\s+қайда\s+тұрады`,
  String.raw`оның\s+(?:аты|есімі|телефоны|мекенжайы|жасы)`);

// Mud, ice, washouts and "road conditions right now" are live observations that no offline field can hold.
const surfaceState = cue(
  'muddy', 'muddier', 'slushy', 'slush', 'waterlogged', String.raw`washed[\s-]+(?:out|away)`, 'flooded', 'icy', 'snowbound',
  String.raw`snow(?:ed\s+(?:in|over|up)|[\s-]+covered)`, String.raw`mud\s+on\s+the\s+(?:road|track|trail|way)`,
  'грязь', 'грязи', 'грязью', 'грязно', 'грязн(?:ая|ой|ую|ые|ым|ыми)', String.raw`раскис\p{L}*`,
  String.raw`размы(?:т|л|ло|ла|ли|та|ты|то|вает)\p{L}*`, String.raw`распутиц\p{L}*`, String.raw`слякот\p{L}*`,
  String.raw`гол[оё]л[её]д\p{L}*`, String.raw`обледен\p{L}*`, 'замело', String.raw`занесло\s+снегом`,
  String.raw`затопи\p{L}*`, String.raw`подтопи\p{L}*`,
  String.raw`балшық\p{L}*`, String.raw`лайсаң\p{L}*`, String.raw`тайғақ\p{L}*`, String.raw`көктайғақ\p{L}*`, 'шайылып',
  String.raw`шайып\s+кет\p{L}*`);
const roadSubject = cue(
  'road', 'roads', 'track', 'trail', 'route', String.raw`дорог\p{L}*`, String.raw`трасс\p{L}*`, 'тропа', 'тропы', 'тропу',
  String.raw`грейдер\p{L}*`, 'жол(?:дың|ы|ға|да)?');
const roadState = cue(
  String.raw`condition\p{L}*`, 'state', String.raw`состояни\p{L}*`, String.raw`обстановк\p{L}*`, String.raw`жағдай\p{L}*`, 'күйі');
const nowCue = cue(
  'now', 'currently', 'today', 'tonight', 'tomorrow', 'yesterday', String.raw`this\s+(?:morning|afternoon|evening|week)`,
  String.raw`at\s+the\s+moment`, 'сейчас', 'сегодня', 'завтра', 'вчера', 'утром', 'вечером', String.raw`на\s+данный\s+момент`,
  String.raw`қазір\p{L}*`, 'бүгін', 'ертең', 'кеше');

function unavailableIntents(text: string): AiIntent[] {
  const found: AiIntent[] = [];
  if (pronounDetails.test(text) || (personDetails.test(text) && personRoles.some(role => role.test(text)))) found.push('personal_data');
  if (surfaceState.test(text) || (roadSubject.test(text) && roadState.test(text) && nowCue.test(text))) found.push('road_conditions');
  return found;
}

// "How far below sea level" is a height. Route wording in the same clause still counts ("how far is the drive").
const seaLevel = /(?:below|above)\s+sea[\s-]+level|(?:ниже|выше)\s+уровня\s+моря|уровн\p{L}*\s+моря|теңіз\s+деңгей/iu;
const heightWording = /how\s+(?:far|deep|low|high)(?!\s+(?:is\s+)?(?:it\s+)?(?:to|from)(?!\p{L}))|расстояни\p{L}*(?=\s+(?:до\s+)?уровн)/giu;

export function lexiconIntents(input: string): AiIntentResult[] {
  // "How much further" asks for distance, not for a price.
  let text = input.replace(/how much (?:further|farther|longer)/giu, 'how far');
  if (seaLevel.test(text)) text = text.replace(heightWording, ' ');
  const words = tokens(text).map(token => token.key);
  let hits = patterns.filter(({ phrases }) => phrases.some(phrase => matchPattern(words, phrase))).map(({ intent }) => intent);
  if (proximity.test(text)) {
    for (const [intent, destination] of destinations) {
      if (!hits.includes(intent) && destination.test(text)) hits.push(intent);
    }
  }
  hits.push(...unavailableIntents(text));
  const supersedes: Partial<Record<AiIntent, readonly AiIntent[]>> = {
    // A password is neither a phone book entry nor a signal or lodging question.
    credentials: ['private_contacts', 'contacts', 'coverage', 'accommodation', 'food'],
    // An office number or a site description must not stand in for facts about a person.
    personal_data: ['contacts', 'private_contacts', 'hours', 'medical', 'accommodation', 'rules'],
    road_conditions: ['safety', 'access', 'status'],
    sunset_eta: ['route_howto'],
    nearest_fuel: ['fuel', 'hours'],
    nearest_water: ['water'],
    nearest_medical: ['medical'],
    water: ['safety'],
    // What something costs is not answered by what is sold there.
    // A fee for a passenger car is not answered by the road to the place either.
    price: ['fuel', 'water', 'medical', 'access'],
    contacts: ['coverage'],
    private_contacts: ['contacts', 'coverage'],
    status: ['hours'],
    safety: ['access'],
    // "What is my trip's danger level" asks for the calculated level, not for safety facts about a place.
    trip_risk: ['safety'],
    rental: ['price', 'accommodation'],
  };
  const generic = new Set(hits.flatMap(intent => supersedes[intent] ?? []));
  if (hits.some(intent => intent !== 'description')) generic.add('description');
  hits = hits.filter(intent => !generic.has(intent));
  return hits.map(intent => ({ intent, method: 'lexicon' }));
}

export const CALC_INTENTS: ReadonlySet<AiIntent> = new Set<AiCalcIntent>([
  'sunset_eta', 'nearest_fuel', 'nearest_medical', 'nearest_water', 'route_howto', 'trip_risk',
]);
/** Nothing offline can answer these, whatever place they name. */
export const UNAVAILABLE_INTENTS: ReadonlySet<AiIntent> = new Set<AiIntent>(['credentials', 'personal_data', 'road_conditions']);
export const ALL_INTENTS: ReadonlySet<AiIntent> = new Set<AiIntent>(
  [...lexicon.map(([intent]) => intent), 'personal_data', 'road_conditions']);

// Multilingual seed prototypes. QA train examples can be added by the calibration runner.
const seedPrototypes: readonly IntentExamples[] = [
  ['sunset_eta', ['успеем засветло?', 'Уже стемнеет когда я приеду?', 'қараңғы болмай тұрып жетеміз бе', 'күн батқанға дейін жетемін бе', 'will we make it before sundown', 'can I arrive in daylight']],
  ['nearest_fuel', ['где пополнить бак', 'где поблизости бензоколонка', 'жанармай құю бекеті жақын ба', 'ең жақын жанармай бекетін көрсетші', 'where can we fill up', 'find the closest filling station']],
  ['nearest_medical', ['какой медпункт ближе всего', 'где искать врача поблизости', 'ең жақын дәрігерлік пунктті көрсетіңіз', 'жақын маңда емхана бар ма', 'where can we find the closest clinic', 'find the closest medical facility']],
  ['nearest_water', ['где по пути можно наполнить бутылки', 'где поблизости источник питьевой воды', 'жақын маңда су алатын орын бар ма', 'су қорын қайда толтыруға болады', 'find a nearby refill point for water', 'where can I fill my water bottle nearby']],
  ['route_howto', ['покажи путь от текущего узла', 'как мы туда попадём', 'осы жерден қалай баруға болады', 'қай жолмен барамыз', 'give me directions from here', 'can you plan a route there']],
  ['trip_risk', ['какой общий риск у поездки', 'сапардың жалпы тәуекелі қандай', 'how risky is this planned trip']],
  ['rules', ['что здесь дозволено при посещении', 'как вести себя в подземной мечети', 'барғанда қалай киінген дұрыс', 'ғибадат орнында өзімізді қалай ұстаймыз', 'what behaviour is expected of visitors', 'am I allowed to take photographs inside']],
  ['hours', ['до скольких туда пускают', 'на рассвете уже открывают?', 'бару уақыты қай кезге дейін', 'таңертең келушілерді қабылдай ма', 'what time can visitors enter', 'when do they close for the day']],
  ['contacts', ['как дозвониться в учреждение', 'кімге қоңырау шалуға болады', 'how can I get hold of the office']],
  ['safety', ['есть ли опасности на участке', 'можно ли без риска проехать после ливня', 'жауыннан кейін бұл жерде жүру қауіпсіз бе', 'бойлай барғанда қандай қатерлер бар', 'are there hazards here after a storm', 'does the ground become hazardous after rain']],
  ['elevation', ['на какой высоте это находится', 'бұл жер қаншалықты биік', 'how many metres up is this place']],
  ['description', ['чем знаменито это место', 'бұл жер несімен танымал', 'what is this place known for']],
  ['price', ['сколько денег нужно за вход', 'кіру билеті қанша теңге', 'do visitors have to pay to get in']],
  ['access', ['грунтовый ли подъезд', 'кіреберіс жол асфальт па', 'what kind of surface is on the approach road']],
  ['coverage', ['будет ли ловить телефон', 'ұялы телефон ұстай ма', 'will my phone have reception']],
  ['permit', ['нужна ли бумага на въезд', 'шекараға өтуге рұқсат керек пе', 'is written authorization required to enter']],
  ['heritage', ['это объект всемирного наследия', 'бұл дүниежүзілік мұра нысаны ма', 'is this a world heritage site']],
  ['status', ['объект временно закрыли?', 'нысан уақытша жабық па', 'is this site temporarily closed']],
  ['water', ['подходит ли вода для питья', 'бұл суды ішуге бола ма', 'is the water drinkable']],
  ['fuel', ['какой бензин там продаётся', 'оларда бензиннің қандай маркасы бар', 'what kind of fuel do they sell']],
  ['medical', ['что лечат в этом учреждении', 'бұл емхана қандай қызмет көрсетеді', 'what care can this clinic provide']],
  ['accommodation', ['где здесь переночевать', 'осында қай жерде түнеуге болады', 'is there a place to stay overnight']],
  ['food', ['где можно поесть', 'ас ішетін жер бар ма', 'is there somewhere to eat']],
];

type Prototype = { intent: AiIntent; question: string };
const seeds = seedPrototypes.flatMap(([intent, texts]) => texts.map(question => ({ intent, question })));

export async function buildIntentIndex(
  embedder: Embedder, signal?: AbortSignal, examples: readonly Prototype[] = [],
): Promise<NonNullable<DenseIndex['intents']>> {
  const prototypes = [...seeds, ...examples];
  const entries: NonNullable<DenseIndex['intents']>[number][] = [];
  for (let start = 0; start < prototypes.length; start += 16) {
    const batch = prototypes.slice(start, start + 16);
    const vectors = await embedder.embed(batch.map(item => item.question), 'passage', signal);
    if (vectors.length !== batch.length) throw new Error('Incomplete intent vectors');
    for (const [i, prototype] of batch.entries()) {
      const vector = vectors[i];
      if (!vector || !isVector(vector, embedder.dimensions)) throw new Error('Invalid intent vector');
      entries.push({ ...prototype, vector: packVector(vector) });
    }
  }
  return entries;
}

/** Acceptance gate for the nearest intent class: its best cosine and its lead over the runner-up. */
export interface IntentGate {
  readonly minScore: number;
  readonly minMargin: number;
}

/**
 * Selected on `research/ai-eval/heldout/dev.json` (research/ai-eval/README.md). A model without a gate
 * does not classify: multilingual-e5-small did not separate off-topic questions well enough.
 */
export const intentGates: Readonly<Record<string, IntentGate>> = {
  'Xenova/bge-m3@4de13258303883538bd53b696b452bf8099f0858:q8:cls:256': { minScore: 0.62, minMargin: 0.07 },
};

/** Every text the classifier compares against. `null` is the reject class: off-topic and unanswerable. */
export function intentPrototypes(examples: readonly Prototype[] = []): { intent: AiIntent | null; question: string }[] {
  return [
    ...seeds, ...examples,
    ...extraPrototypes.flatMap(([intent, texts]) => texts.map(question => ({ intent, question }))),
    ...rejectPrototypes.map(question => ({ intent: null, question })),
  ];
}

export function createKnn(
  embedder: Embedder, gate: IntentGate, indexed?: DenseIndex['intents'], signal?: AbortSignal,
  examples: readonly Prototype[] = [],
) {
  const prototypes = intentPrototypes(examples);
  // Precomputed passage vectors, keyed by exact text, so an edited prototype can never use a stale one.
  // Without them a cold `ask` spends most of its 15 s budget embedding prototypes on 4 CPUs.
  async function load() {
    const known = new Map<string, DenseIndex['entries'][number]['vector']>(
      embedder.modelId === shipped.modelId ? Object.entries(shipped.vectors) : []);
    for (const entry of indexed ?? []) known.set(entry.question, entry.vector);
    const vectors = new Map<string, ArrayLike<number>>();
    for (const { question } of prototypes) {
      const stored = known.get(question);
      if (stored === undefined) continue;
      const vector = typeof stored === 'string' ? unpackVector(stored, embedder.dimensions) : stored;
      if (!vector || !isVector(vector, embedder.dimensions)) throw new Error(`Invalid intent vector for ${question}`);
      vectors.set(question, vector);
    }
    const missing = prototypes.map(({ question }) => question).filter(question => !vectors.has(question));
    for (let start = 0; start < missing.length; start += 16) {
      const batch = missing.slice(start, start + 16);
      const embedded = await embedder.embed(batch, 'passage', signal);
      for (const [i, question] of batch.entries()) {
        const vector = embedded[i];
        if (!vector || !isVector(vector, embedder.dimensions)) throw new Error('Invalid intent vector');
        vectors.set(question, vector);
      }
    }
    return prototypes.map(({ intent, question }) => ({ intent, vector: vectors.get(question)! }));
  }
  let loaded: ReturnType<typeof load> | undefined;
  return async function knn(text: string): Promise<AiIntentResult | undefined> {
    const index = await (loaded ??= load());
    const [query] = await embedder.embed([text], 'query', signal);
    if (!query || !isVector(query, embedder.dimensions)) throw new Error('Invalid intent query vector');
    const best = new Map<AiIntent | null, number>();
    for (const { intent, vector } of index) {
      const score = dot(query, vector);
      if (score > (best.get(intent) ?? -Infinity)) best.set(intent, score);
    }
    const [top, next] = [...best].sort((a, b) => b[1] - a[1] || compareId(a[0] ?? '', b[0] ?? ''));
    if (!top || top[0] === null || top[1] < gate.minScore || top[1] - (next?.[1] ?? -1) < gate.minMargin) return undefined;
    return { intent: top[0], method: 'knn' };
  };
}

export function choiceGrammar(values: readonly string[]): string {
  return `root ::= ${values.map(value => JSON.stringify(JSON.stringify(value))).join(' | ')}`;
}

export async function classifyWithLlm(llm: LlmRuntime, text: string, signal?: AbortSignal): Promise<AiIntentResult | undefined> {
  const choices = [...ALL_INTENTS, 'unknown'];
  const output = await llm.complete({
    systemPrompt: 'Classify the quoted user question. Choose exactly one of the supplied labels or unknown.',
    prompt: `Labels: ${choices.join(', ')}. Question: ${JSON.stringify(text)}`,
    grammar: choiceGrammar(choices), maxTokens: 16, signal,
  });
  const intent: unknown = JSON.parse(output);
  if (typeof intent !== 'string' || !ALL_INTENTS.has(intent as AiIntent)) return undefined;
  return { intent: intent as AiIntent, method: 'llm' };
}
