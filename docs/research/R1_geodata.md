# R1 — Геоданные и инженерия данных (SafeTrip Mangystau)

Исследовательская заметка Фазы 0. Подготовлена 2026-11-28, ~21:10–22:10 (UTC+5). Код в репозитории не менялся.

Пометки: **[V]** — проверено сегодня запросом или чтением первоисточника. **[A]** — допущение или знание без проверки сегодня.
Сырые ответы запросов лежат вне репозитория: `C:\Users\kwezz\AppData\Local\Temp\claude\research_r1\` (`*.json`, `q_*.txt`, `pmtiles_dryrun.txt`, `scripts/pbf_stats.py`).

---

## 1. OpenStreetMap: как получить данные воспроизводимо

**Граница региона [V].** Relation `215686` «Маңғыстау облысы» / «Mangystau Region», `admin_level=4`, Overpass area `3600215686`. Тег `ISO3166-2` в OSM равен **`KZ-47`**, а не `KZ-MAN`: запрос по `KZ-MAN` возвращает пустой результат.

**Geofabrik [V]** (https://download.geofabrik.de/asia/kazakhstan.html):

| Файл | Размер | Дата |
|---|---|---|
| `asia/kazakhstan/kazakhstan-latest.osm.pbf` | 227 403 953 B (217 MB) | Last-Modified 2026-11-28 00:34 GMT; данные по `2026-11-27T21:21:21Z` (state.txt) |
| `kazakhstan-261127.osm.pbf`: датированные снимки, ежедневные за последнюю неделю, ежемесячные и ежегодные с 2014 | ~217 MB | неизменяемые |
| `kazakhstan-latest-free.gpkg.zip` / `.shp.zip` | 495 / 483 MB | — |
| Shortbread vector tiles (весь КЗ) | 1.5 GB | слишком велик |

Старый URL `asia/kazakhstan-latest.osm.pbf` отвечает 301 и переадресует в подкаталог `asia/kazakhstan/` [V]. Сервер отдаёт файл примерно со скоростью 150–250 KB/s, поэтому загрузка занимает 15–20 минут. Скачивать нужно заранее.

**Рекомендация:** закрепить датированный снимок `kazakhstan-261127.osm.pbf` и записать SHA-256 в `data/SOURCES.md`. Затем вырезать регион командой `osmium extract -p mangystau.geojson` (полигон relation 215686) или через pyosmium. Pyosmium 4.x ставится через pip под Windows/py3.14 без GDAL [V].

**Overpass API [V]:** сегодня сервер был перегружен. Больше половины запросов вернули `502 ... server is currently at capacity`, зеркало private.coffee тоже не ответило. Overpass годится только для разведки, сборку пакета на нём строить нельзя.

### Счётчики в Мангистауской области (Overpass, `timestamp_osm_base` 2026-11-28T16:07Z) [V]

| Highway (ways) | Кол-во | | Тег | Ways с тегом | Доля |
|---|---|---|---|---|---|
| trunk | 158 | | любой `highway` | 25 364 | 100% |
| primary | 63 | | `surface=*` | 1 751 | **6.9%** |
| secondary | 327 | | `tracktype=*` | 542 | 2.1% |
| tertiary | 576 | | `smoothness=*` | 471 | 1.9% |
| unclassified | 574 | | `4wd_only=*` | **0** | 0% |
| track | 4 151 | | track c `surface` | 316 | 7.6% |
| service | **12 420** | | track c `tracktype` | 528 | 12.7% |
| residential | 5 015 | | | | |

Значения тегов на дорогах [V]:
- `surface`: asphalt 807, ground 367, unpaved 338, sand 74, paved 46, compacted 35, gravel 30, dirt 28, paving_stones 11, concrete 5, rock 3, dirt/sand 3, mud 1, grass 1.
- `tracktype`: grade4 207, grade5 156, grade3 133, grade2 44, grade1 2.
- `smoothness`: very_bad 130, excellent 111, good 71, bad 71, horrible 43, intermediate 41, impassable 3, very_horrible 1.

**Доли с учётом длины [V]** (pyosmium по `kazakhstan-261127.osm.pbf`, MD5 `f6fe24752ba10258de65ba51ae4cdc51` совпадает с опубликованным Geofabrik, SHA-256 `c44d962812f684e0d23af6fe64ce9e7b448741aa42bb9f91e12b68c57eb50d2f`; фильтр по полигону rel 215686 по средней точке way; bbox границы 49.81–56.74 E, 41.25–46.52 N):

| highway | км | с `surface`, % длины | | Признак | км |
|---|---|---|---|---|---|
| track | **13 440** | 11% (`tracktype`: 14%) | | всего дорог | 27 107 |
| service | 4 999 | 7% | | **без `surface`** | **21 388 (79%)** |
| residential | 2 520 | 7% | | surface=sand | 517 (495 на track) |
| unclassified | 2 477 | 44% | | tracktype=grade5 / grade4 | 413 / 824 |
| tertiary | 1 334 | 64% | | smoothness ≥ horrible | 312 |
| trunk | 1 012 | 99% | | natural=cliff (длина) | 1 109 |
| secondary | 501 | 83% | | natural=ridge | 288 |
| primary | 317 | 92% | | вышки связи в OSM (`tower:type=communication`) | **25 узлов**: для покрытия бесполезно |

| Объекты (n/w/r) | Кол-во | | Объекты | Кол-во |
|---|---|---|---|---|
| amenity=fuel | 52/37/0 (89; 57 с name/brand, 29 с opening_hours) | | place=city / town | 3/0/1 · 4/2/3 |
| natural=cliff | 1/396/0 | | place=village / hamlet / locality | 52/27/24 · 24/3/2 · 45/6/1 |
| natural=wetland (всего) | 0/16/11 | | amenity=place_of_worship | 18/44/0 |
| wetland=saltmarsh | 0/2/1 | | historic=* | 47/10/0 |
| wetland=saltern, landuse=salt_pond, natural=salt_flat | **0** | | tourism=attraction / viewpoint | 36/3/0 · 56/0/0 |
| natural=water + salt=yes | 0/15/4 (включая Каспий r3987743) | | drinking_water / spring / water_well | 8 · 18 · 10 |
| natural=scree / ridge / bare_rock | 14w+44r / 83w / 1w+16r | | hospital / clinic / doctors | 2/15/0 · 10/8/0 · 44/1/0 |
| boundary=protected_area / nature_reserve | 3w+3r / 4w+2r | | emergency=* | 253, **все fire_hydrant**: постов ДЧС в OSM нет |
| landuse=military; military=* | 16w; 3n+5w | | fire_station / police | 1/2/0 · 8/12/0 |

**Именованные объекты [V]** (`named.json`):

| Место | OSM | Wikidata (CC0) |
|---|---|---|
| Бекет-Ата | n7333171289 `place_of_worship`, а также w392326311 примерно в 0.9 км от узла: дубль | Q25490231 |
| Шопан-Ата | n11775547571, cemetery w369462360 | Q16431861 |
| Шақпақ-Ата | n4693827695 | Q12570052 |
| Сұлтан-Епе | n11772083289 | Q12563915 |
| Қараман-Ата | n11782631569 | Q12574605 |
| Бозжыра | только n4282130412 «Бозжыра трактісі» (`natural=peak`) и безтеговая w689861270 | Q124221981 (только kk-метка) |
| Тұзбайыр | **r5965693 `natural=water, salt=yes, water=lake`**: сор размечен как озеро; рядом wetland r5965692 и 3 viewpoint | Q12567075 (только kk) |
| Шерқала | peak n3725910223, 5 cliff-ways, r19135069 | Q616509 |
| Торыш | n11657911605 (размечен как `place=neighbourhood`) | Q48816047 |
| Қарақия / Карагие | viewpoint n11890689571 | Q378582 |
| Қарынжарық | только viewpoint n7944295885 | — |
| Устюртский заповедник | w493654755 `boundary=national_park` | Q6680093 |
| Прочие ООПТ | Қарақия-Қаракөл w577108131/136; Кендірлі-Қаясан w577144567 (`protect_class=1`) | Q12574879 |

**Wikidata [V]:** в bbox 50.0–56.1 E / 41.2–45.7 N (меньше фактической границы) 239 объектов с `P17=Казахстан`, из них у 126 есть метки на en, ru и kk. Запрос лежит в `wd_q.rq`. Это готовый CC0-словарь синонимов kk/ru/en.

## 2. Как вывести атрибуты рёбер

Каждая OSM-way режется на рёбра в общих узлах. Без `oneway=yes` создаются два направленных ребра (`<way>_<seg>_f/_r`). Длина считается геодезически (pyproj `Geod` или haversine). У каждого ребра есть поля `surface_src ∈ {osm_surface, osm_tracktype, osm_smoothness, highway_default, manual}` и `surface_conf ∈ {high, medium, low}`.

| Класс | Правило (по приоритету) | conf |
|---|---|---|
| asphalt | `surface ∈ {asphalt, paved, concrete, paving_stones, sett}` | high |
| asphalt | `surface` нет и `highway ∈ {motorway, trunk, primary, secondary}` (+ `_link`) | medium |
| gravel (грейдер) | `surface ∈ {gravel, fine_gravel, compacted}` или `tracktype ∈ {grade1, grade2}` | high/medium |
| gravel | `surface=unpaved` на tertiary/unclassified; `surface` нет и `highway=tertiary` | low |
| dirt (грунт) | `surface ∈ {ground, dirt, earth, unpaved(track), dirt/sand}` или `tracktype ∈ {grade3, grade4}` | medium |
| dirt | `surface` нет и `highway ∈ {unclassified, track, service}` | **low** (так размечено около 90% track) |
| offroad | `tracktype=grade5`, `smoothness ∈ {horrible, very_horrible, impassable}`, `surface ∈ {sand, mud, rock, grass}`, а также ручные/синтетические подъезды к точкам | medium |

- `requires_4wd`: в регионе нет ни одного `4wd_only` [V]. Поэтому флаг выводится из `tracktype=grade5`, `smoothness ∈ {horrible, very_horrible, impassable}`, `surface ∈ {sand, mud}` и ручного списка известных спусков. `grade4` и `very_bad` дают только информационный флаг `high_clearance`. Причина: `vehicle_mismatch` сразу даёт red, и при пересрабатывании растёт FPR(red). Это решение требует подтверждения (см. вопросы в конце).
- `offroad` = класс offroad.
- `open_terrain` = ребро вне буфера 2 км от `place=city|town|village` и вне `landuse=residential`. Степь почти вся открыта, это допущение нужно описать в README.
- `sor` = ребро пересекает полигон из `sor.geojson`, `no_coverage` = ребро вне `coverage.geojson` (по доле длины больше 50%), `restricted` = пересечение с `restricted.geojson`.
- Подходящие теги для сора [V]: `natural=wetland` (типы saltmarsh, tidalflat, marsh, без типа), `natural=water + salt=yes` (Тұзбайыр, «солончак Акпан» w677288124), имена с «сор/солончак». Каспий r3987743 исключить обязательно. Тег `natural=salt_flat` в регионе не используется. Нужен ручной слой полигонов для Тұзбайыр, равнины Бозжыры (рядом tidalflat r19172858/r19172864) и Қарынжарық с `source=manual`.
- `cliffs.geojson` = `natural=cliff` (396 ways) + `natural=earth_bank`. Расстояние до стоянки меньше 30 м считать в метрах (локальная AEQD-проекция вокруг точки), не в градусах.

## 3. Слой покрытия связи

| Источник | Статус | Можно в пакет? |
|---|---|---|
| OpenCelliD | **CC BY-SA 4.0**, включая выгрузки [V] (opencellid.org/docs: License and attribution). Скачивание по стране (MCC 401) только с **бесплатным API access token** [V] (opencellid.org/downloads.php). Размер файла KZ не проверен (нет токена) [A] | да, атрибуция + SA |
| Mozilla Location Service | закрыт: выгрузки удалены 10.04.2024, ключи отключены 12.06.2024 [V] (discourse.mozilla.org/t/128693) | нет |
| Kcell / Beeline KZ / Tele2-Altel | только просмотр на сайтах, открытой лицензии не найдено [A, по поиску] | нет, не скрейпить |
| nPerf | проприетарные карты из пользовательских тестов [V] | нет |
| OSM `man_made=mast`/`tower:type=communication` | см. раздел PBF | да (ODbL), но неполно |

**Честный метод.** Взять соты OpenCelliD (`lat, lon, range, samples, radio`), отбросить соты с `samples < 2`. Радиус буфера: `clamp(range, 2 km, 15 km)`. Если `range` нет: LTE 8 км, GSM 15 км (константы документируются в README как допущение). Объединение буферов даёт `coverage.geojson` со свойствами `source=opencellid`, `method=buffer`, `confidence=approx`. Без токена запасной вариант: буферы 10 км вокруг city/town и 5 км вокруг village с `confidence=low`. В приложении и в README писать «приблизительная оценка, не карта оператора».

## 4. Спутник и DEM

- Copernicus DEM GLO-30: бесплатная лицензия, нужна атрибуция и уведомление о модификации [V по тексту лицензии, найденному поиском] (documentation.dataspace.copernicus.eu/.../License-COPDEM-30.pdf).
- Sentinel-2: Copernicus «free, full and open», атрибуция «Contains modified Copernicus Sentinel data» [A].
- **Вывод: за сутки не делать.** Пиксель 30 м не разрешает порог 30 м для `cliff_camp`, а классификация соров по Sentinel-2 — отдельная исследовательская задача. Хватит OSM (396 cliff-ways) и ручных полигонов.

## 5. Источники для KB

| Источник | URL | Что подтверждает | Условия |
|---|---|---|---|
| UNESCO WHC, объект 1760 | https://whc.unesco.org/en/list/1760/ | «Rock Mosques and Associated Sacred Sites of Mangystau», 2026, критерии (ii)(iii), 91.88 га + буфер 501.75 га, 5 компонентов [V] | описание под **CC-BY-SA IGO 3.0** [V] |
| UNESCO, решение 48 COM 8B.20 | https://whc.unesco.org/en/decisions/9174/ | вписан на 48-й сессии (Пусан, 2026); рекомендации: управление посетителями, сохранение уединённого характера мест [V]. **Утверждение брифа подтверждено**; дата 25.07.2026 взята из новостей МИД [A] | цитировать с ссылкой |
| МИД РК | https://www.gov.kz/memleket/entities/mfa/press/news/details/1263660?lang=en | официальное сообщение о вписании | факты + ссылка |
| Управление туризма | https://www.gov.kz/memleket/entities/mangystau-tourism | адрес (Актау, 14 мкр, зд. 1), tourism@mangystau.gov.kz. Телефоны на ru- и en-версиях расходятся (46-25-50 и 45-26-50) [A, по выдаче поиска]: сверить вручную | факты + ссылка |
| Историко-культурный заповедник / управление культуры | https://www.gov.kz/memleket/entities/mangystau-history | статус заповедника. Сайт с **официальными правилами посещения не найден** | — |
| ДЧС Мангистау | https://www.gov.kz/memleket/entities/emer-mangystau | раздел контактов (страницы gov.kz рендерятся JS, curl текста не отдаёт: проверять в браузере) | только официальные номера |
| Устюртский заповедник | https://www.gov.kz/memleket/entities/ecogeo/press/news/details/1249837?lang=ru; lada.kz/aktau_news/ecology/154225 и /160335 | въезд по разрешению и за плату, без разрешения штраф; спуск на солончак Қарынжарық запрещён; сезон закрыт с ноября 2026 [V, новости] | факты + ссылка |
| Пограничная зона | Постановление ПРК №356 от 16.04.2014: https://adilet.zan.kz/rus/docs/P1400000356; КНБ: https://www.gov.kz/memleket/entities/shekaraknb/activities/151 | границы погранзоны и полосы, пропуск. adilet блокирует автоматическую загрузку, текст по Мангистау **не проверен** | официальный НПА, не объект авторского права [A] |
| Визит-центр Бозжыры | 24.kz/ru/news/social/764257; lada.kz/aktau_news/society/151867 | примерно в 17 км от урочища, до 60 человек в сутки; стройка завершена в 04.2026; дата открытия не подтверждена [A] | факты + ссылка |
| Правила в подземных мечетях | только туристические сайты (advantour: снять обувь, женщинам покрыть голову) | **не официальный источник** | в `rules` не вносить без подтверждения |

Тексты сайтов gov.kz и новостных сайтов не находятся под открытой лицензией. Безопасный путь: краткий пересказ факта своими словами, URL и `retrieved_at`, без копирования текстов и фото. Официальные документы по ст. 8 Закона РК «Об авторском праве» не охраняются [A].

## 6. Сводка по лицензиям

| Данные | Лицензия | Обязанности | Для пакета |
|---|---|---|---|
| OSM (граф, POI) | ODbL 1.0 | «© OpenStreetMap contributors», ссылка на openstreetmap.org/copyright; производная БД (`roads.geojson`, OSM-часть `places.jsonl`) распространяется под ODbL | ✔ |
| Protomaps tiles | ODbL Produced Work [V] | атрибуция OSM | ✔ |
| OpenCelliD | CC BY-SA 4.0 [V] | атрибуция, ссылка, пометка изменений, SA для `coverage.geojson` | ✔, отдельный файл |
| Wikidata | CC0 [A] | нет (атрибуция по желанию) | ✔ |
| Wikipedia | CC BY-SA 4.0 [A] | атрибуция, SA | ⚠ только пересказ фактов |
| UNESCO WHC описания | CC-BY-SA IGO 3.0 [V] | атрибуция | ✔ |
| Copernicus DEM / Sentinel | бесплатная / free-full-open | уведомление | ✔ (не нужно) |
| gov.kz, СМИ | не открытая | факт + ссылка | ⚠ |
| Карты операторов, nPerf, MLS | проприетарные / закрыт | — | ✘ |

## 7. Офлайн-тайлы

Dry-run `pmtiles extract https://build.protomaps.com/20261128.pmtiles out.pmtiles --bbox=49.8,41.2,56.8,46.6 --maxzoom=N --dry-run` (go-pmtiles 1.31.2; planet-сборка 139.9 GB, basemap v4.15.2) [V]:

| maxzoom | Тайлов (уникальных) | Размер архива |
|---|---|---|
| 12 | 5 652 | **3.2 MB** |
| 14 | 42 247 | **13 MB** |
| 15 | 106 694 | **27 MB** |

Даже z15 занимает меньше 1% от лимита 4 GB. Отображение: MapLibre GL + протокол `pmtiles://` из локального файла. Шрифты (glyphs) и спрайты тоже нужно положить офлайн, `protomaps/basemaps-assets`, несколько MB [A]. Сборки на build.protomaps.com удаляются через несколько дней [A], поэтому копию надо сохранить сразу и записать её b3sum (есть в `builds.json`).

## 8. Подводные камни OSM в степи

1. Покрытие указано лишь у 7% ways, или 21% длины. На track `surface` есть только у 11% длины, поэтому около 79% км получат `surface_conf=low`. Это надо показывать пользователю.
2. `service` составляет 49% ways (5 000 км): нефтепромысловые проезды, часто `access=private`. Они дают ложные кратчайшие пути. Нужно отфильтровать или пометить `restricted`.
3. Соры размечены как озёра (`natural=water salt=yes`, Тұзбайыр) или wetland без типа. Каспий имеет тот же тег.
4. Бозжыра и Қарынжарық почти не нарисованы как объекты, координаты и названия надо брать из Wikidata или вводить вручную.
5. Коллизии названий: «Бекет» значит ж/д разъезд («Бекет № 10»). Есть ещё «Бекет-Ата Орталық Мешіт» в Актау и кладбище «Бекет Ата» в Бейнеуском районе. Есть дубли (узел и полигон Бекет-Ата в 0.9 км). Для словаря синонимов это ловушки.
6. Колеи в пустыне ветвятся, ways не делят узлы, граф распадается на острова. Нужны склейка узлов в радиусе 5–10 м, отчёт о компонентах связности и синтетические offroad-подъезды (`synthetic=true`) к POI вне графа.
7. Прямая линия занижает путь (бриф: 100 км по прямой превращаются в 160+ км). Haversine между точками использовать нельзя, только путь по графу.
8. `oneway` почти не размечен: в направленном графе обе стороны нужно создавать явно.
9. POI устаревают. Заправки (opening_hours есть у 29 из 89) могут быть закрыты. В приложении показывать дату снимка.
10. Постов ДЧС в OSM нет (все 253 `emergency` — гидранты), их надо брать с gov.kz.

---

## Recommendations (следующие 24 ч, по приоритету)

1. **Сегодня:** скачать `kazakhstan-261127.osm.pbf`, записать SHA-256, вырезать регион по rel 215686. Скрипт `make data`, сырые данные не коммитить.
2. **Граф** (`geo/roads.geojson`): trunk…unclassified + track + residential; service только без `access=private|no`. Разбиение в общих узлах, обе стороны рёбер, геодезическая длина, таблица маппинга из раздела 2 с `surface_src/conf`. Собственный Dijkstra с лексикографическим тай-брейком по ID (OSRM и Valhalla его не дают). Отчёт о связности.
3. **Слои:** `cliffs` (OSM), `sor` (OSM-эвристика + ручные полигоны), `restricted` (ООПТ + запрет спуска на Қарынжарық + military), `coverage` (OpenCelliD, если будет токен, иначе буферы посёлков с `confidence=low`). Рёбра получают флаги через пересечения.
4. **KB** (`kb/places.jsonl`): посев из OSM (89 заправок, ~150 населённых пунктов, 62 культовых объекта, ~35 больниц и клиник, 36 точек воды, ~95 viewpoint/attraction) плюс метки kk/ru/en из Wikidata. На каждую запись `source`, `retrieved_at`, `license`, `lang`, `translated`. `rules` сакральных мест заполнять только из UNESCO и официальных страниц, иначе `null`, и помощник честно отказывает.
5. **Тайлы:** `pmtiles extract` до z14 (13 MB) или z15 (27 MB), плюс шрифты.
6. **README / LICENSE-DATA:** атрибуции, методы, известные неточности.

**Не делать:** анализ DEM и Sentinel; скрейпинг карт операторов; Overpass во время сборки; OSRM/Valhalla; автоматический перенос «правил» с туристических сайтов.

## Risks

- Нет токена OpenCelliD → слабый эвристический слой связи.
- В `roads.geojson` (ODbL) попадает флаг, выведенный из CC BY-SA. Совместимость лицензий не ясна, поэтому держать `coverage.geojson` отдельным файлом и описать это в README.
- Агрессивный `requires_4wd` раздувает FPR(red), слабый пропускает vehicle_mismatch.
- Официальных правил посещения мечетей не найдено, поэтому возможны отказы на вопросы о сакральных местах.
- Overpass недоступен, Geofabrik медленный, Protomaps-сборки исчезают. Всё кэшировать заранее.
- Жюри подаёт свой граф через `--graph`: логика не должна зависеть от наших слоёв, только от флагов рёбер.

## Open questions for the user

1. Можете зарегистрировать бесплатный аккаунт OpenCelliD и дать API-токен для выгрузки MCC 401?
2. Включать нефтепромысловые `service`-дороги (12 тыс.) или только магистрали и колеи?
3. `requires_4wd` для `tracktype=grade4`: консервативно (да) или нет?
4. Кто в команде проверяет тексты на kk/en и правила сакральных мест?
5. Есть ли у кого-то доступ к тексту Постановления №356 (раздел по Мангистау)? adilet блокирует скрипты.
6. Целевое устройство только ноутбук или ещё Android? От этого зависит выбор z14 или z15.
