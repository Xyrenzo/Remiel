# Основание сценариев поездок (ТЗ §6.3)

ТЗ §6.3: сценарии поездок, погоду и вопросы команда составляет сама, «опираясь на типовые причины ЧП из раздела 2 и открытые сводки МЧС». Здесь каждая причина из §2 и каждый фактор §4.5 связаны с источником и с поездками в `data/trips_train.jsonl` и `data/trips_val.jsonl`, которые его проверяют.

**Чем это является и чем нет.** Числа в сценариях (температура, осадки, порывы, запас воды и топлива, время выезда) — синтетические конкурсные входы, подобранные под пороги §4.5 и граничные случаи Приложения А. Они не взяты из конкретного происшествия. Источники ниже объясняют, *почему* сценарий нужен, а не откуда его числа. Метки строит независимый оракул `tools/oracle` по правилам ТЗ; пользователь подтвердил проверку сценариев поездок, погодных допущений, вопросов и эталонной разметки по §6.3 ([запись о проверке](../data/trips_labels/manual_review.md)).

Группы поездок: `SYN-*` — по одному сценарию на фактор и его границу на синтетическом графе (`tools/oracle/make_synthetic.py`); `MIX-*` — случайные многодневные сочетания факторов с «ловушкой» маршрута; `RG-*` — поездки по настоящему графу Мангистау (`tools/oracle/make_region.py`).

## Типовые причины ЧП из ТЗ §2

| Причина (ТЗ §2) | Источник | Факторы §4.5 | Поездки (примеры) |
|---|---|---|---|
| Солончак после дождя | Происшествия, приведённые в ТЗ §2: машина с туристами увязла в солончаке у Тузбаира (Курсив); после непогоды у Бозжыры в грязи застряли два автобуса (Казинформ). Предупреждение ДЧС: на размокшем грунте машина может застрять ([Lada.kz, ноябрь 2026](https://www.lada.kz/aktau_news/society/160564-mangistauskikh-voditelei-predupredili-ob-opasnosti-na-dorogakh-10-noiabria.html), источник `lada-dchs-rain` записи `mangystau-steppe-safety`) | `sor_wet` | `SYN-14-sor-5-1mm`, `SYN-15-sor-exact-5mm` (граница, green), `SYN-17-sor-edge-override`, `SYN-18-sor-segment-override-day2`, `RG-sor-approach-wet`, `RG-sor-approach-threshold` (граница, green) |
| Кончилось топливо | ТЗ §2: до Бекет-Ата 300 км, заправок и сервисов на маршруте нет (Tour-Mangystau). ДЧС перед выездом советует проверить запас топлива ([Lada.kz](https://www.lada.kz/aktau_news/society/160467-shtormovoi-noiabr-spasateli-napomnili-zhiteliam-mangistau-o-pravilakh-bezopasnosti.html), `lada-dchs-storm`) | `fuel_gap` | `SYN-01-fuel-just-over`, `SYN-02-fuel-exact-80` (граница, green), `SYN-04-fuel-station-unavailable`, `SYN-05-fuel-station-off-route`, `SYN-06-fuel-two-days-second-interval`, `RG-aktau-zhanaozen-low-fuel`, `RG-beineu-shetpe-low-fuel`, `RG-aktau-shetpe-beineu-station-unavailable` |
| Выехали поздно и не успели до заката | ТЗ §2 (типовая причина); до Бекет-Ата около 5 часов езды (Tour-Mangystau) | `after_sunset`, `long_drive` | `SYN-19-arrive-late`, `SYN-20-arrive-one-minute-before-sunset` (граница, green), `SYN-21-stop-pushes-after-sunset`, `SYN-24-astronomy-clearly-night`, `SYN-34-long-day-asphalt`, `SYN-36-long-second-day-only`, `SYN-52-pilgrimage-day-trip`, `RG-aktau-beineu-late`, `RG-shetpe-aktau-evening` |
| Одна машина без связи | ТЗ §2: сотовой связи на маршруте нет. Совет брать GPS-навигатор и по возможности спутниковый телефон ([Lada.kz, 11.04.2026](https://www.lada.kz/in_details/151740-sezon-vyezdov-na-prirodu-nachalsia-kakie-opasnosti-podsteregaiut-v-stepi-mangistau.html), `lada-steppe`) | `no_coverage_long`, `single_vehicle_offroad` | `SYN-07-nocov-101km-two-cars`, `SYN-08-nocov-time-only`, `SYN-09-nocov-short-single-offroad`, `SYN-10-nocov-single-offroad-red`, `SYN-13-nocov-across-days`, `RG-sultan-epe-solo` |
| Мало воды в жару | Не менее 5 л воды на человека в сутки (`lada-steppe`; совпадает с порогом §4.5). Правила безопасности в жару ([МЧС РК, 16.06.2025](https://www.gov.kz/memleket/entities/emer/press/news/details/1017888?lang=ru), `mchs-summer`) | `heat_water` | `SYN-27-heat-low-water`, `SYN-28-heat-water-exactly-5` (граница, green), `SYN-30-heat-one-segment-day2`, `SYN-53-summer-two-hazards`, `RG-bozzhyra-hot`, `RG-bozzhyra-hot-enough-water` (контраст: воды достаточно, `heat_water` нет) |

## Остальные факторы §4.5

| Фактор | Основание | Поездки (примеры) |
|---|---|---|
| `vehicle_mismatch` | ТЗ §4.1: признак полного привода сохраняется для оценки риска; аренда машины без 4WD (ТЗ §2) | `SYN-31-mismatch-fwd`, `SYN-32-mismatch-two-edges`, `SYN-33-four-wd-ok` (контраст: 4WD, green), `SYN-50-route-via-mandatory-point` |
| `wind_dust` | Штормовые предупреждения ДЧС Мангистау (`lada-dchs-storm`) | `SYN-37-wind-open`, `SYN-38-wind-exactly-15` (граница, green), `SYN-39-wind-two-open-edges`, `RG-aktau-shetpe-gusts` |
| `cliff_camp` | Стоянки у обрывов Бозжыры и Устюрта; граница 30 м из Приложения А | `SYN-40-cliff-12m`, `SYN-42-cliff-second-camp`, `SYN-51-bozzhyra-style-weekend`, `RG-ybykty-camp-scenario` |
| `permit_required` | ТЗ §4.5: зоны с пропуском (пограничная зона, заповедник) | `SYN-43-permit-zone`, `SYN-47-sacred-plus-permit` |
| `sacred_site_rules` | ТЗ §2: включение сакральных мест в список ЮНЕСКО (июль 2026) увеличит поток паломников; правила из записи места | `SYN-44-sacred-only`, `SYN-45-sacred-two-sites`, `SYN-52-pilgrimage-day-trip`, `RG-beket-pilgrimage`, `RG-sultan-epe-return` |

Все 12 факторов и все три уровня есть и в `train` (75 поездок), и в `val` (46 поездок): `python tools/eval/evaluate.py --split val --oracle` пересчитывает метки оракулом.

## Вопросы

Вопросы в `data/qa_*.jsonl` составлены по сценарию §3 (закат, ближайшая заправка, поведение в мечети, контакты, отказ на отсутствующий факт). С 01.12.2026 в `train` и `dev` добавлены 186 ответимых вопросов из полей базы (`tools/oracle/qa_generated.py`, правило отбора зафиксировано до замеров), чтобы во всех наборах вместе было около 15 % правильных отказов: 63 из 420. Набор `val` (63 вопроса) закреплён и не менялся.
