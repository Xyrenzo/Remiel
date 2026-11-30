// usage: node tools/data/kb/review_sheet.ts — writes docs/kb_review_batch1.md from data/kb/places.jsonl.
import { readFileSync, writeFileSync } from 'node:fs';
import type { KbPlace } from '../../../packages/contracts/src/kb.ts';

const places = new Map(readFileSync('data/kb/places.jsonl', 'utf8').trim().split('\n')
  .map((line) => JSON.parse(line) as KbPlace).map((p) => [p.id, p]));

const GROUPS: [string, string[]][] = [
  ['Сакральные объекты и ЮНЕСКО', ['beket-ata', 'shopan-ata', 'shakpak-ata', 'karaman-ata', 'sultan-epe',
    'rock-mosques-unesco-series', 'masat-ata', 'kenty-baba', 'ustyurt-plateau']],
  ['Экстренные службы и организации', ['dchs-mangystau', 'tourism-department-mangystau']],
  ['Природа и достопримечательности', ['ustyurt-reserve', 'karynzharyk', 'bozzhyra', 'bozzhyra-viewpoint', 'sherkala',
    'torysh', 'tuzbair', 'tuzbair-viewpoint', 'karagiye', 'zhygylgan', 'otpan-tau', 'tamshaly-gorge',
    'aktau-history-museum']],
  ['Населённые пункты', ['np-aktau', 'np-beyneu', 'np-shetpe', 'np-zhanaozen', 'np-fort-shevchenko', 'np-kuryk']],
];

const LABELS: Record<string, string> = {
  description: 'Описание', rules: 'Правила', hours: 'Часы работы', contacts: 'Контакты', water: 'Вода', fuel: 'Топливо',
  medical: 'Медицина', access: 'Подъезд', safety: 'Безопасность', permit: 'Разрешение', heritage: 'Охранный статус',
  status: 'Статус работы',
};
const SOURCE_KINDS: Record<string, string> = {
  unesco: 'ЮНЕСКО', official: 'официальный', law: 'правовой акт', osm: 'OpenStreetMap', wikidata: 'Wikidata',
  media: 'СМИ', guide: 'турсайт',
};
const cell = (v: string) => v.replaceAll('|', '\\|');
const total = GROUPS.reduce((n, [, ids]) => n + ids.length, 0);

const out: string[] = [
  '# Проверка базы знаний, пакет 1', '',
  '<!-- Файл создаётся скриптом tools/data/kb/review_sheet.ts. Решения пишите в чат или в копию файла. -->', '',
  `Здесь ${total} записей. **Человек их ещё не проверял.** Статус каждой записи \`needs_review\`; он меняется только после вашего подтверждения.`, '',
  'Статистики использования нет. В пакет вошли ключевые места из задания и записи, которые часто встречаются в тестовых вопросах и разметке репозитория.', '',
  'Тексты написаны ИИ-ассистентом по указанным источникам (ru). Версии kk и en являются машинным переводом. Названия отмечены `needs_review` или `machine_translated`. Полные тексты на трёх языках лежат в `data/kb/places.jsonl`.', '',
  '**Как ответить:** по каждой записи напишите «верно» или «исправить: …» и укажите её ID. Если вы подтверждаете только часть (например, только русский текст), так и напишите.', '',
  '## Что проверить в первую очередь', '',
  '1. **Телефоны ДЧС** (`dchs-mangystau`) и управления туризма. Они взяты со страниц gov.kz 29.11.2026. Откройте страницы и сверьте номера; звонить на экстренные номера для проверки не нужно.',
  '2. **Бекет-Ата.** Консультативный орган ИКОМОС [рекомендовал включить объект без Бекет-Ата](https://whc.unesco.org/document/227358). Комитет в [решении 48 COM 8B.20](https://whc.unesco.org/en/decisions/9174/) включил все пять частей по критериям (ii) и (iii). Это видно по копии страницы решения, сохранённой с сайта ЮНЕСКО; [сообщение МИД РК](https://www.gov.kz/memleket/entities/mfa/press/news/details/1263660?lang=en) тоже называет пять мечетей. Откройте решение в браузере и подтвердите.',
  '3. **Плато Устюрт** не входит в Список всемирного наследия. [Страница Предварительного списка](https://whc.unesco.org/en/tentativelists/6571/) (копия от 29.11.2026): «Ustyurt: Landscapes and Aran Hunting Traps», подано 25.08.2021. Прежнее название в базе было неточным и исправлено. О [подаче номинации](https://caspianpost.com/culture/kazakhstan-submits-dossier-for-ustyurt-s-unesco-nomination) в сентябре 2025 года известно только из СМИ; на какой стадии она сейчас, неизвестно. Устюртский заповедник и плато в базе записаны отдельно.',
  '4. **Заповедник и Карынжарык.** Разрешение, сезон и запрет спуска взяты из СМИ (Lada.kz). Официальный документ с этими правилами не найден.',
  '5. **Правила посещения святынь.** Ни у одного из 10 сакральных объектов базы нет поля `rules`. Текст правил в официальном или первичном источнике пока не найден. В решении ЮНЕСКО упоминаются нормы поведения, связанные с духовными практиками, без перечисления самих норм. Рекомендация в `data/mitigations.csv` предлагает уточнить правила у смотрителей или управляющей организации. Если у вас есть документ музея-заповедника или другой официальный текст, пришлите ссылку.',
  '6. Записи, основанные только на OpenStreetMap, имеют низкую или среднюю достоверность. Координаты показывают точку на карте. Они не подтверждают, что туда можно проехать.', '',
];

let index = 0;
for (const [title, ids] of GROUPS) {
  out.push(`## ${title}`, '');
  for (const id of ids) {
    const p = places.get(id);
    if (!p) throw new Error(`unknown place ${id}`);
    out.push(`### ${++index}. ${p.names.ru} — \`${p.id}\``, '',
      '| Язык | Название | Статус названия |', '|---|---|---|',
      ...(['kk', 'ru', 'en'] as const).map((l) => `| ${l} | ${cell(p.names[l])} | ${p.names_i18n[l].status} |`), '');
    for (const [name, field] of Object.entries(p.fields)) {
      const links = field.source_ids.map((sid) => {
        const s = p.sources.find((x) => x.id === sid)!;
        return `[${SOURCE_KINDS[s.kind]}](${s.url}) (доступ ${s.accessed_at})`;
      });
      out.push(`- **${LABELS[name] ?? name}** (достоверность: ${field.confidence}${field.basis === 'inferred' ? ', выведено из данных' : ''}${field.as_of ? `, на ${field.as_of}` : ''}): ${field.text.ru}`,
        `  - Источник: ${links.join('; ')}`);
    }
    if (p.flags.sacred && !p.fields.rules) out.push('- **Правила посещения:** нет данных (подтверждённый источник не найден).');
    if (p.coordinates) {
      const geo = p.sources.find((s) => s.id === p.geo?.source_id);
      out.push(`- **Точка на карте:** ${p.coordinates[1]}, ${p.coordinates[0]} ([источник](${geo?.url})); привязка к графу дорог: ${p.graph.node_id ? `есть, ${p.graph.snap_distance_m} м от точки` : 'нет'}.`);
    }
    out.push('', 'Статус: `needs_review` · Решение: ☐ верно ☐ исправить', '');
  }
}
writeFileSync('docs/kb_review_batch1.md', `${out.join('\n').trimEnd()}\n`);
console.log(`${index} records`);
