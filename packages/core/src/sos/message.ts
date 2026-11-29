import { SOS_MAX_CHARS } from '@remiel/contracts';
import type { SosRequest, SosResult, SosStatus } from '@remiel/contracts';
import { nano, nanoToDecimalString } from '../num/index.ts';

const cyrillic: Record<string, string> = {
  а: 'a', ә: 'a', б: 'b', в: 'v', г: 'g', ғ: 'gh', д: 'd', е: 'e',
  ё: 'yo', ж: 'zh', з: 'z', и: 'i', і: 'i', й: 'y', к: 'k', қ: 'q',
  л: 'l', м: 'm', н: 'n', ң: 'ng', о: 'o', ө: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ұ: 'u', ү: 'u', ф: 'f', х: 'kh', һ: 'h',
  ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e',
  ю: 'yu', я: 'ya',
};

const labels: Record<SosStatus, SosResult['status_label']> = {
  needs_coordinates: { kk: 'Координаттарды енгізіңіз', ru: 'Введите координаты', en: 'Enter coordinates' },
  prepared: { kk: 'Жіберуге дайын', ru: 'Подготовлено к отправке', en: 'Ready to send' },
};

export function transliterate(value: string): string {
  return [...value.normalize('NFC')].map(character => {
    const lower = character.toLowerCase();
    const mapping = cyrillic[lower];
    return mapping === undefined ? character : lower === character ? mapping : mapping.toUpperCase();
  }).join('')
    .normalize('NFKD')
    .replace(/\p{Mark}/gu, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2010-\u2014]/g, '-')
    // Printable ASCII in the GSM-7 basic table. Extension characters cost two septets.
    .replace(/[^A-Za-z0-9 !"'#$%&()*+,\-./:;<=>?@_\u00a0]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function coordinate(value: number, maximum: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= maximum;
}

export function buildSos(input: SosRequest): SosResult {
  const checkin_at = input.checkin_at ?? null;
  const [longitude, latitude] = input.coordinates ?? [];
  if (latitude === undefined || longitude === undefined || !coordinate(latitude, 90) || !coordinate(longitude, 180)) {
    const status = 'needs_coordinates';
    return { text: '', length: 0, status, status_label: labels[status], missing: ['coordinates'], checkin_at };
  }

  const coordinates = `SOS ${latitude},${longitude}`;
  const people = input.people != null && Number.isSafeInteger(input.people) && input.people > 0
    ? ` P=${input.people}`
    : '';
  const waterNano = nano(input.water_l);
  const water = waterNano !== null && waterNano >= 0 ? ` W=${nanoToDecimalString(waterNano)}L` : '';
  const vehicle = transliterate(input.vehicle ?? '');
  const description = transliterate(input.description ?? '');
  const missing = [
    !people && 'people', !vehicle && 'vehicle', !water && 'water_l', !description && 'description',
  ].filter((field): field is string => typeof field === 'string');
  let details = coordinates + people;
  if (vehicle) {
    const available = SOS_MAX_CHARS - details.length - water.length - ' CAR='.length;
    if (available > 0) details += ` CAR=${vehicle.slice(0, available).trimEnd()}`;
  }
  details += water;
  if (description && details.length < SOS_MAX_CHARS - 1) {
    details += ` ${description.slice(0, SOS_MAX_CHARS - 1 - details.length).trimEnd()}`;
  }
  const status = 'prepared';
  return { text: details, length: details.length, status, status_label: labels[status], missing, checkin_at };
}
