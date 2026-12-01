import type { AiIntent, AiLanguage } from '@remiel/contracts/ai-runtime';
import type { CalcPart, KbTextStatus } from './types.ts';

export const templateStatus: Readonly<Record<AiLanguage, KbTextStatus>> = {
  en: 'machine_translated', kk: 'machine_translated', ru: 'needs_review',
};
const labels: Record<AiIntent, readonly [ru: string, kk: string, en: string]> = {
  sunset_eta: ['время прибытия и заката', 'жету уақыты мен күннің бату уақыты', 'arrival and sunset times'],
  nearest_fuel: ['маршрут до доступной заправки', 'қолжетімді жанармай бекетіне дейінгі бағыт', 'a route to an available fuel station'],
  nearest_medical: ['маршрут до медучреждения', 'медициналық мекемеге дейінгі бағыт', 'a route to a medical facility'],
  nearest_water: ['маршрут до источника воды', 'су көзіне дейінгі бағыт', 'a route to a water source'],
  route_howto: ['граф, начальный узел или пункт назначения для маршрута', 'бағытқа қажетті жол графы, бастапқы немесе межелі нүкте', 'the road graph, origin, or destination for the route'],
  trip_risk: ['данные для оценки риска поездки', 'сапар тәуекелін бағалауға қажет деректер', 'the inputs needed to assess trip risk'],
  rules: ['правила посещения', 'келу ережелері', 'visiting rules'],
  hours: ['часы работы', 'жұмыс уақыты', 'opening hours'],
  contacts: ['официальные контакты', 'ресми байланыс деректері', 'official contact details'],
  safety: ['данные о безопасности', 'қауіпсіздік деректері', 'safety information'],
  description: ['описание места', 'орынның сипаттамасы', 'a description of the place'],
  price: ['стоимость', 'бағасы', 'pricing information'],
  access: ['сведения о подъезде', 'кіреберіс жол туралы мәлімет', 'access road information'],
  coverage: ['данные о покрытии мобильной сети', 'ұялы желі қамтуы туралы деректер', 'mobile coverage information'],
  permit: ['требования к пропуску', 'рұқсатнама талаптары', 'permit requirements'],
  heritage: ['сведения об охранном статусе', 'мұраның қорғалу мәртебесі', 'heritage status'],
  status: ['актуальный статус работы', 'жұмыс істеуінің қазіргі мәртебесі', 'current operating status'],
  water: ['данные об источнике воды', 'су көзі туралы деректер', 'water source information'],
  fuel: ['виды топлива', 'жанармай түрлері', 'fuel types'],
  medical: ['сведения о медицинских услугах', 'медициналық қызметтер туралы деректер', 'medical service information'],
  accommodation: ['сведения о ночлеге', 'түнеу орны туралы мәлімет', 'accommodation information'],
  food: ['сведения о местах питания', 'тамақтану орындары туралы мәлімет', 'food and dining information'],
  weather: ['прогноз погоды', 'ауа райы болжамы', 'a weather forecast'],
  private_contacts: ['личные контактные данные', 'жеке байланыс деректері', 'private contact details'],
  rental: ['сведения о прокате', 'жалға беру туралы мәлімет', 'rental information'],
  elevation: ['данные о высоте', 'биіктік туралы деректер', 'height information'],
  credentials: ['пароли и коды доступа', 'құпиясөздер мен қол жеткізу кодтары', 'passwords or access credentials'],
  personal_data: ['личные сведения о людях', 'жеке адамдар туралы дербес мәліметтер', 'personal information about individuals'],
  road_conditions: [
    'текущее состояние дороги или трассы (оперативных данных офлайн нет)',
    'жолдың қазіргі жағдайы (офлайн режимде жедел дерек жоқ)',
    'current road or track conditions (live data is not available offline)',
  ],
};

const translations = {
  ru: {
    missing: (value: string) => `Нет подтверждённых данных: ${value}.`,
    place: 'однозначное название или ID места',
    question: 'какая информация запрошена',
    malformed: 'текст вопроса',
    inferred: (value: string) => `По оценке на основе источника: ${value}`,
  },
  kk: {
    missing: (value: string) => `Расталған дерек жетіспейді: ${value}.`,
    place: 'орынның нақты атауы немесе ID',
    question: 'қандай ақпарат сұралғаны',
    malformed: 'сұрақ мәтіні',
    inferred: (value: string) => `Дереккөзге сүйенген бағалау: ${value}`,
  },
  en: {
    missing: (value: string) => `Verified information is missing: ${value}.`,
    place: 'an unambiguous place name or ID',
    question: 'which information is being requested',
    malformed: 'the question text',
    inferred: (value: string) => `Source-based estimate: ${value}`,
  },
};
export type Missing = AiIntent | 'place' | 'question' | 'malformed' | 'destination';
const destinationLabel = {
  ru: 'пункт назначения маршрута (назовите, куда ехать)',
  kk: 'бағыттың межелі пункті (қайда бару керегін атаңыз)',
  en: 'the destination of the route (name the place to go to)',
};

const quoted = { ru: (text: string) => `«${text}»`, kk: (text: string) => `«${text}»`, en: (text: string) => `“${text}”` };

/** `topic` names an unrecognised request in the user's own words instead of "which information is requested". */
export function missingText(lang: AiLanguage, missing: Missing, name?: string, topic?: string): string {
  const t = translations[lang];
  const value = missing === 'question' && topic ? quoted[lang](topic)
    : missing === 'destination' ? destinationLabel[lang]
    : missing === 'place' || missing === 'question' || missing === 'malformed'
    ? t[missing]
    : labels[missing][lang === 'ru' ? 0 : lang === 'kk' ? 1 : 2];
  return t.missing(name ? `${name} — ${value}` : value);
}

// Question words, particles and prepositions: what is left after them is the thing asked about.
const topicStop = new Set((
  'есть ли в во на у о об про к ко с со до по из от за для там тут здесь это эта этот эти то такой какой какая какое какие ' +
  'каков какова где когда как что кто чем можно ли нужно надо мне нам нас мы я вы ты он она они их его ее её был была было ' +
  'будет бы же а и или но не нет да ну скажите скажи подскажите подскажи пожалуйста сколько который которая которые имеется ' +
  'бар жоқ ма ме ба бе па пе ғой қандай қайда қашан қалай не кім неше қанша осы сол бұл мұнда онда жерде және немесе ' +
  'бола болады айтыңызшы айтшы өтінемін бізге маған біз мен сен сіз ол олар оның да де та те ' +
  'is are was were be there here a an the at in on of to for from with by any some do does did what where when how who ' +
  'which can could i we you he she it they my our your me us please tell know'
).split(' '));

/** The content words of an unrecognised question, at most five, as written. Empty when nothing is left. */
export function topicOf(text: string, _lang: AiLanguage): string | undefined {
  const words = text.split(/[^\p{L}\p{N}-]+/u).map(word => word.replace(/^-+|-+$/gu, ''))
    .filter(word => word && word.length > 1 && !topicStop.has(word.toLowerCase()));
  return words.length ? words.slice(0, 5).join(' ') : undefined;
}

export function fieldText(lang: AiLanguage, name: string, text: string, inferred: boolean, heading = false): string {
  const value = inferred ? translations[lang].inferred(text) : text;
  return heading ? `${name} — ${value}` : `${name}: ${value}`;
}

export function clockText(iso: string): string {
  return iso.slice(11, 16);
}

// Names stay in their dictionary form around an arrow: declining every KB name by rule would misspell some.
const unnamedEnds = {
  ru: ['ваша позиция', 'заданная точка'],
  kk: ['қазіргі орныңыз', 'көрсетілген нүкте'],
  en: ['your position', 'the set destination'],
} as const;

/** "Aktau → Bozzhyra", so a traveller sees how a name was understood. Empty when neither end has a name. */
function routeTitle(lang: AiLanguage, from?: string, to?: string): string {
  if (!from && !to) return '';
  const title = `${from ?? unnamedEnds[lang][0]} → ${to ?? unnamedEnds[lang][1]}`;
  return title.charAt(0).toUpperCase() + title.slice(1);
}

/** Whole minutes as calculated, with hours spelled out for long drives. */
function driveText(lang: AiLanguage, minutes: number): string {
  const total = `${minutes} ${lang === 'en' ? 'min' : 'мин'}`;
  const hours = Math.floor(minutes / 60);
  if (!Number.isInteger(minutes) || !hours) return total;
  const rest = minutes % 60;
  return `${total} (${{
    ru: `около ${hours} ч ${rest} мин`, kk: `шамамен ${hours} сағ ${rest} мин`, en: `about ${hours} h ${rest} min`,
  }[lang]})`;
}

/** `name` is the destination of a "nearest" answer; `ends` names the two ends of a route. */
export function calculationText(
  lang: AiLanguage, part: CalcPart, name?: string, ends: { from?: string; to?: string } = {},
): string {
  const title = routeTitle(lang, ends.from, ends.to);
  const lead = title ? `${title}. ` : '';
  if (part.intent === 'sunset_eta') {
    const arrival = clockText(part.arrival_at);
    const sunset = clockText(part.sunset_at);
    // Show dates too when the offset-local dates differ.
    const sameDate = part.arrival_at.slice(0, 10) === part.sunset_at.slice(0, 10);
    const when = sameDate ? arrival : `${part.arrival_at.slice(0, 10)} ${arrival}`;
    const sunsetWhen = sameDate ? sunset : `${part.sunset_at.slice(0, 10)} ${sunset}`;
    const delta = Math.abs(part.margin_min);
    const relation = Math.sign(part.margin_min);
    const ru = relation > 0 ? `Прибытие до заката. Запас времени — ${delta} мин.`
      : relation < 0 ? `Прибытие после заката на ${delta} мин.` : 'Прибытие в момент заката.';
    const kk = relation > 0 ? `Күн батардан ${delta} минут бұрын жетесіз.`
      : relation < 0 ? `Күн батқаннан кейін ${delta} минут өткенде жетесіз.` : 'Күн батқан кезде жетесіз.';
    const en = relation > 0 ? `Arrival is ${delta} min before sunset.`
      : relation < 0 ? `Arrival is ${delta} min after sunset.` : 'Arrival is at sunset.';
    return lead + {
      ru: `Расчётное прибытие в ${when}, закат в ${sunsetWhen}. ${ru}`,
      kk: `Болжамды жету уақыты — ${when}, күннің батуы — ${sunsetWhen}. ${kk}`,
      en: `Estimated arrival is at ${when} and sunset is at ${sunsetWhen}. ${en}`,
    }[lang];
  }
  if (part.intent === 'route_howto') {
    const arrival = part.arrival_at ? ` ${{
      ru: 'Прибытие', kk: 'Жету уақыты', en: 'Arrival',
    }[lang]} — ${clockText(part.arrival_at)}.` : '';
    const drive = driveText(lang, part.drive_min);
    return lead + {
      ru: `Длина маршрута — ${part.distance_km} км, время в пути — ${drive}.`,
      kk: `Бағыт ұзындығы — ${part.distance_km} км, жол уақыты — ${drive}.`,
      en: `The route is ${part.distance_km} km and the driving time is ${drive}.`,
    }[lang] + arrival;
  }
  if (part.intent === 'trip_risk') {
    const risk = {
      green: { ru: 'зелёный', kk: 'жасыл', en: 'green' },
      yellow: { ru: 'жёлтый', kk: 'сары', en: 'yellow' },
      red: { ru: 'красный', kk: 'қызыл', en: 'red' },
    }[part.risk][lang];
    return {
      ru: `Расчётный уровень риска поездки — ${risk}.`,
      kk: `Сапардың есептелген тәуекел деңгейі — ${risk}.`,
      en: `The calculated trip risk level is ${risk}.`,
    }[lang];
  }
  const destination = {
    nearest_fuel: { ru: 'Ближайшая заправка по данным расчёта', kk: 'Есеп бойынша ең жақын жанармай бекеті', en: 'Nearest fuel station in the calculation' },
    nearest_medical: { ru: 'Ближайшее медучреждение', kk: 'Ең жақын медициналық мекеме', en: 'Nearest medical facility' },
    nearest_water: { ru: 'Ближайший источник воды', kk: 'Ең жақын су көзі', en: 'Nearest water source' },
  }[part.intent][lang];
  return {
    ru: `${destination}: ${name}, ${part.distance_km} км по графу.`,
    kk: `${destination}: ${name}, жол графы бойынша ${part.distance_km} км.`,
    en: `${destination}: ${name}, ${part.distance_km} km by the road graph.`,
  }[lang];
}
