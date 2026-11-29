import type { AppliedMitigation, Language } from '../mitigations/index.ts';
import { provenanceStatus } from '../parse/provenance.ts';
import type { RiskAssessment } from '../risk/assess.ts';
import { knownEdges } from '../risk/observations.ts';
import type { Evidence, Factor, FactorCode, TripEvaluation } from '../risk/types.ts';

type LocalizedText = Record<Language, string>;
type FactorText = (location: string, evidence: Evidence) => LocalizedText;

const uncertain = (status: Evidence[string] | undefined) => status === 'inferred' || status === 'unknown';
const competitionFuelGap: FactorText = (id, e) => ({
  kk: `${id}: жанармай құйылмайтын ${e.distance_km} км, жүріс қоры ${e.available_range_km} км.`,
  ru: `${id}: ${e.distance_km} км без заправки при запасе хода ${e.available_range_km} км.`,
  en: `${id}: the ${e.distance_km} km fuel interval exceeds 80% of the available ${e.available_range_km} km range.`,
});

const factorText: Record<FactorCode, FactorText> = {
  fuel_gap: (id, e) => ({
    kk: `${id}: жанармай құймай жүретін ${e.distance_km} км қолжетімді ${e.available_range_km} км жүріс қорының 80%-ынан асады.`,
    ru: `${id}: ${e.distance_km} км без заправки превышают 80% доступного запаса хода (${e.available_range_km} км).`,
    en: `${id}: ${e.distance_km} km without refuelling exceeds 80% of the available ${e.available_range_km} km range.`,
  }),
  no_coverage_long: (id, e) => {
    const parts = (minutes: string) => [
      e.distance_km !== undefined && `${e.distance_km} km`,
      e.drive_min !== undefined && `${e.drive_min} ${minutes}`,
    ].filter(Boolean).join(', ');
    if (uncertain(e.no_coverage_status)) return {
      kk: `${id}: байланыс болмауы мүмкін (${parts('мин').replace(' km', ' км')}).`,
      ru: `${id}: возможный разрыв связи (${parts('мин').replace(' km', ' км')}).`,
      en: `${id}: possible coverage gap (${parts('min')}).`,
    };
    return {
      kk: `${id} байланыссыз: ${parts('мин').replace(' km', ' км')}.`,
      ru: `${id} без связи: ${parts('мин').replace(' km', ' км')}.`,
      en: `${id} without coverage: ${parts('min')}.`,
    };
  },
  sor_wet: (id, e) => uncertain(e.sor_status) ? {
    kk: `${id}: сор болуы мүмкін. Соңғы 72 сағатта ${e.rain_72h_mm} мм жауын-шашын жауды.`,
    ru: `${id}: возможный солончак. За 72 ч выпало ${e.rain_72h_mm} мм осадков.`,
    en: `${id}: possible salt flat. Precipitation over 72 h was ${e.rain_72h_mm} mm.`,
  } : {
    kk: `${id}: сорда соңғы 72 сағатта ${e.rain_72h_mm} мм жауын-шашын жауды.`,
    ru: `${id}: на солончаке выпало ${e.rain_72h_mm} мм осадков за 72 ч.`,
    en: `${id}: the salt flat received ${e.rain_72h_mm} mm of precipitation in 72 h.`,
  },
  after_sunset: (id, e) => ({
    kk: `${id}: келу уақыты ${localTime(e.arrival_at)}, күн ${localTime(e.sunset_at)} батады.`,
    ru: `${id}: прибытие в ${localTime(e.arrival_at)} после заката в ${localTime(e.sunset_at)}.`,
    en: `${id}: arrival at ${localTime(e.arrival_at)} is after sunset at ${localTime(e.sunset_at)}.`,
  }),
  heat_water: (id, e) => ({
    kk: `${id}: ${e.temp_c} °C, адам басына тәулігіне ${e.water_l_per_person_day} л су.`,
    ru: `${id}: ${e.temp_c} °C, ${e.water_l_per_person_day} л воды на человека в сутки.`,
    en: `${id}: ${e.temp_c} °C with ${e.water_l_per_person_day} L of water per person per day.`,
  }),
  single_vehicle_offroad: (id, e) => uncertain(e.surface_status) || uncertain(e.offroad_status) || uncertain(e.no_coverage_status) ? {
    kk: `${id}: бір көлік өтеді. Дерек бойынша жолсыз жер мен байланыс үзілуі мүмкін.`,
    ru: `${id}: едет одна машина. По данным графа возможны бездорожье и отсутствие связи.`,
    en: `${id}: one vehicle. Road data indicates possible off-road conditions and loss of coverage.`,
  } : {
    kk: `${id}: бір көлік байланыссыз жолсыз жермен өтеді.`,
    ru: `${id}: одна машина на бездорожье без связи.`,
    en: `${id}: one vehicle travelling off-road without coverage.`,
  },
  vehicle_mismatch: (id, e) => e.requires_4wd_status && (e.requires_4wd_status !== 'observed' || !e.requires_4wd_source) ? {
    kk: `${id}: толық жетек қажет болуы мүмкін. Көліктің жетегі — ${e.drive}.`,
    ru: `${id}: может потребоваться полный привод. Привод машины — ${e.drive}.`,
    en: `${id}: four-wheel drive may be required. The vehicle uses ${e.drive}.`,
  } : {
    kk: `${id}: толық жетек керек. Көліктің жетегі: ${e.drive}.`,
    ru: `${id}: требуется полный привод. Привод машины: ${e.drive}.`,
    en: `${id}: four-wheel drive is required. The vehicle uses ${e.drive}.`,
  },
  long_drive: (id, e) => ({
    kk: `${id}: рөлде ${e.drive_min} мин.`,
    ru: `${id}: ${e.drive_min} мин за рулём.`,
    en: `${id}: ${e.drive_min} min of driving.`,
  }),
  wind_dust: (id, e) => uncertain(e.open_terrain_status) ? {
    kk: `${id}: жер ашық болуы мүмкін. Жел екпіні — ${e.gust_m_s} м/с.`,
    ru: `${id}: участок может быть открытым. Порывы ветра — ${e.gust_m_s} м/с.`,
    en: `${id}: possibly exposed terrain with gusts of ${e.gust_m_s} m/s.`,
  } : {
    kk: `${id}: ашық учаскеде жел екпіні ${e.gust_m_s} м/с.`,
    ru: `${id}: порывы ${e.gust_m_s} м/с на открытом участке.`,
    en: `${id}: gusts of ${e.gust_m_s} m/s on exposed terrain.`,
  },
  cliff_camp: (id, e) => ({
    kk: `${id}: тұрақ жардан ${e.cliff_distance_m} м жерде.`,
    ru: `${id}: стоянка в ${e.cliff_distance_m} м от обрыва.`,
    en: `${id}: the camp is ${e.cliff_distance_m} m from the cliff edge.`,
  }),
  permit_required: (id, e) => uncertain(e.restricted_status) ? {
    kk: `${id}: кіру шектелуі мүмкін. Рұқсат талаптарын тексеріңіз.`,
    ru: `${id}: возможны ограничения на въезд. Проверьте требования к пропуску.`,
    en: `${id}: access may be restricted. Check permit requirements.`,
  } : {
    kk: `${id} аймағына кіру үшін рұқсат қажет.`,
    ru: `Для въезда в зону ${id} нужен пропуск.`,
    en: `A permit is required to enter ${id}.`,
  },
  sacred_site_rules: (id, e) => e.rules_citation ? {
    kk: `${id}: киелі нысан, бару ережелері нысанның жазбасында.`,
    ru: `${id}: сакральный объект, правила посещения в записи объекта.`,
    en: `${id}: a sacred site with visitor rules in its record.`,
  } : {
    kk: `${id}: киелі нысан, бару ережелері туралы дерек жетіспейді.`,
    ru: `${id}: сакральный объект, сведений о правилах посещения недостаточно.`,
    en: `${id}: a sacred site. Visitor rules are unavailable.`,
  },
};

function localTime(value: Evidence[string] | undefined): string {
  return typeof value === 'string' ? `${value.slice(0, 10)} ${value.slice(11, 16)}` : '';
}

function initialFuelToFinish(factor: Factor, competition: boolean): LocalizedText {
  const { distance_km, available_range_km } = factor.evidence;
  return competition ? {
    kk: `Жолға шыққанда ${available_range_km} км жүріс қоры бар. Маршрут соңына дейін жанармай құйылмайтын ${distance_km} км.`,
    ru: `На старте доступно ${available_range_km} км хода. До конца маршрута ${distance_km} км без заправки.`,
    en: `The ${distance_km} km route exceeds 80% of the available ${available_range_km} km range.`,
  } : {
    kk: `Маршрут соңына дейін жанармай құймай жүретін ${distance_km} км бастапқы ${available_range_km} км жүріс қорының 80%-ынан асады.`,
    ru: `До конца маршрута ${distance_km} км без заправки, что превышает 80% доступного на старте запаса хода (${available_range_km} км).`,
    en: `The ${distance_km} km to the finish without refuelling exceeds 80% of the available ${available_range_km} km starting range.`,
  };
}

const roadDataNotes = [
  ['surface', 'inferred', {
    kk: 'Жол жабынының кейбір түрі жанама деректерден анықталған. Жол жүру уақыты сол бағалауға сүйенеді.',
    ru: 'Тип покрытия на части маршрута определён по косвенным данным. Время в пути рассчитано с учётом этой оценки.',
    en: 'Some road surfaces are inferred. Travel times use those estimates.',
  }],
  ['no_coverage', 'inferred', {
    kk: 'Маршруттың кей бөлігінде ұялы байланыс қамтуы модельмен бағаланған.',
    ru: 'На части маршрута покрытие сотовой связи оценено по модели.',
    en: 'Mobile coverage on parts of the route is estimated from a model.',
  }],
  ['requires_4wd', 'unknown', {
    kk: 'Маршруттың кей бөлігінде толық жетек қажет пе, белгісіз.',
    ru: 'Для части маршрута неизвестно, нужен ли полный привод.',
    en: 'Four-wheel-drive requirements are unknown on parts of the route.',
  }],
  ['sor', 'unknown', {
    kk: 'Маршруттың кей бөлігінде сордың бар-жоғы белгісіз.',
    ru: 'Для части маршрута неизвестно, есть ли солончаки.',
    en: 'Salt-flat presence is unknown on parts of the route.',
  }],
  ['restricted', 'unknown', {
    kk: 'Маршруттың кей бөлігінде кіру шектеулері бар ма, белгісіз.',
    ru: 'Для части маршрута неизвестно, действуют ли ограничения на въезд.',
    en: 'Access restrictions are unknown on parts of the route.',
  }],
] as const;

export interface Summaries {
  summary_kk: string;
  summary_ru: string;
  summary_en: string;
}

/** Translation review metadata for these templates. */
export const SUMMARY_REVIEW_STATUS = {
  kk: 'machine_translated', ru: 'needs_review', en: 'machine_translated',
} as const;

export function summarize(
  input: TripEvaluation,
  assessment: Pick<RiskAssessment, 'factors' | 'level' | 'missing_fields'>,
  measures: readonly AppliedMitigation[],
  /** Keep the competition fuel templates and the exact ТЗ §5.1 example. */
  competitionFuelWording = false,
): Summaries {
  const intervals = input.fuel.intervals;
  const observed = assessment.factors.map(factor => {
    if (factor.code === 'fuel_gap') {
      if (intervals.known && intervals.value.length === 1 &&
          intervals.value[0]?.start_reason === 'trip_start' && intervals.value[0].end_reason === 'finish') {
        return initialFuelToFinish(factor, competitionFuelWording);
      }
      if (competitionFuelWording) return competitionFuelGap(factor.segment, factor.evidence);
    }
    return factorText[factor.code](factor.segment, factor.evidence);
  });

  if (assessment.level === 'insufficient_data') {
    const fields = assessment.missing_fields.join(', ');
    observed.push(fields ? {
      kk: `Жетіспейтін деректер: ${fields}.`,
      ru: `Недостающие данные: ${fields}.`,
      en: `Missing data: ${fields}.`,
    } : {
      kk: 'Тәуекел деңгейін анықтауға деректер жеткіліксіз.',
      ru: 'Данных недостаточно для определения уровня риска.',
      en: 'There is insufficient information to determine the risk level.',
    });
  } else if (observed.length === 0) {
    observed.push({
      kk: 'Тәуекел факторлары анықталмады.',
      ru: 'Факторы риска не выявлены.',
      en: 'No risk factors were detected.',
    });
  }
  const edges = knownEdges(input);
  for (const [attribute, status, note] of roadDataNotes) {
    if (edges.some(edge => provenanceStatus(edge.provenance, attribute) === status)) observed.push(note);
  }

  const render = (language: Language) =>
    [...observed, ...measures.map(measure => measure.definition.text)]
      .map(text => text[language]).join(' ');
  return { summary_kk: render('kk'), summary_ru: render('ru'), summary_en: render('en') };
}
