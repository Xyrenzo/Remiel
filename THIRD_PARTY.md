# Сторонние компоненты, данные, модели и AI-инструменты

Требование ТЗ §8 (п. 5.4.5 Положения): все сторонние компоненты, данные и AI-инструменты перечисляются в репозитории и в презентации. Список составлен 30.11.2026 по `package.json` и `package-lock.json`, Gradle-файлам `apps/mobile/android/` и манифестам `data/manifests/`. Этот же список нужен в презентации (краткая версия — в конце файла).

В колонке «Лицензия проверена»: **да** — сверена с первоисточником, файлом лицензии или метаданными пакета (`license` в установленном npm-пакете, `<license>` в Maven POM); **по ссылке** — указана по карточке или ссылке из манифеста проекта, при этом обновлении первоисточник заново не открывался; **нет** — не сверялась.

## 1. Данные

| Набор | Где используется | Лицензия, атрибуция и условия | Лицензия проверена |
|---|---|---|---|
| [OpenStreetMap](https://www.openstreetmap.org/copyright), выгрузка Geofabrik `kazakhstan-261127.osm.pbf` (данные на 27.11.2026) | дорожный граф, слои, POI, покрытие связи, часть базы мест | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), © OpenStreetMap contributors. Производная база распространяется под ODbL | да |
| [Protomaps basemap](https://protomaps.com/docs/attribution), сборка `20261128` (OSM + Natural Earth) | векторная подложка карты `mangystau.pmtiles` | Produced Work на основе OSM, ODbL 1.0; схема тайлов Protomaps. © OpenStreetMap contributors | да |
| [Copernicus DEM GLO-30 Public](https://registry.opendata.aws/copernicus-dem/) | отмывка рельефа, горизонтали, затенение сигнала в модели связи | [Лицензия Copernicus WorldDEM-30](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf): «produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved». Уведомление по статье 6(c): «The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30» | да |
| [EOxCloudless 2016](https://eox.at/2017/08/sentinel-2-global-cloudless-mosaic/) | спутниковая подложка `mangystau-satellite-2016.pmtiles` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 & 2017). Remiel обрезал региональное покрытие и перекодировал его в WebP. Страницы EOX о лицензии не выделяют выпуск 2016 отдельно: перед коммерческим распространением офлайн-копии нужно подтверждение EOX. **Решение пользователя (30.11):** включить в некоммерческую конкурсную поставку с атрибуцией ([подробности](docs/data_provenance.md)) | да, с оговоркой |
| [Прогноз Open-Meteo](https://open-meteo.com/) (модель ECMWF IFS 0,25°) | необязательное обновление погоды в приложении при наличии сети | [CC BY 4.0](https://open-meteo.com/en/licence), «Weather data by Open-Meteo.com»; бесплатный API — [только для некоммерческого использования](https://open-meteo.com/en/terms). Приложение отправляет точки маршрута с округлением | да (30.11, поток WEATHER) |
| [ERA5](https://doi.org/10.24381/cds.adbb2d47) через Open-Meteo Historical Weather API, 1991–2020 | поставляемая климатология для работы без сети (`packages/weather/data/`) | CC BY 4.0. Contains modified Copernicus Climate Change Service information (1991–2020). [Манифест](data/manifests/weather.json) | да (30.11, поток WEATHER) |
| [Википедия](https://ru.wikipedia.org/) (ru, kk, en) и [Wikivoyage](https://ru.wikivoyage.org/) | описания мест в базе знаний (пересказ и цитаты, ссылка на статью у каждого поля) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); атрибуция — ссылка на статью и её авторов в поле источника; производные тексты в `data/kb/places.jsonl` распространяются на тех же условиях | да |
| [muftyat.kz](https://www.muftyat.kz/) (Духовное управление мусульман Казахстана), weproject.media, orexca.com, kazpravda.kz | общий этикет посещения мечетей и практические заметки; помечены как «не правила конкретного объекта» | цитаты с указанием источника; права авторов сохраняются | по ссылке |
| [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing) | названия kk/ru/en, координаты | CC0 | да |
| UNESCO World Heritage Centre (объект 1760, решение 48 COM 8B.20), [gov.kz](https://www.gov.kz/), 24.kz, caspianpost.com, lada.kz, [ustirt.kz](https://www.ustirt.kz/) | отдельные записи базы мест и порядок пропуска в Устюртский заповедник | открытая лицензия не найдена; краткий пересказ фактов со ссылкой и датой в записи. Условия UNESCO прочитать не удалось (HTTP 403) | нет |
| Сообщения о мобильной связи: [lada.kz](https://www.lada.kz/) (в том числе материалы и интервью Beeline), [акимат Мангистауской области на gov.kz](https://www.gov.kz/org/mangystau/press/news/details/968186?lang=ru), [inaktau.kz](https://www.inaktau.kz/news/2930701/selo-beki-podklucili-k-internetu-i-mobilnoj-svazi) | модель покрытия связи: 37 записей, 36 привязаны к объектам OSM | это опубликованные утверждения 2020–2025 гг., а не замеры. В [reported_coverage.json](data/geo/sources/reported_coverage.json) у каждой записи есть URL, дата и цитата. Права на тексты принадлежат издателям, открытая лицензия не заявлена | нет |
| [OpenCelliD](https://opencellid.org/) | **в поставке данных нет.** Сборщик графа умеет импортировать выгрузку MCC 401 ([инструкция](docs/opencellid.md)) | [CC BY-SA 4.0](https://docs.opencellid.org/docs/attribution). В проверенных выгрузках 2026 г. подходящих записей для Мангистау — 0 ([журнал](progress/COVERAGE.md)). Текущий `coverage.geojson` построен по объектам связи и населённым пунктам OSM, сообщениям из строки выше и рельефу Copernicus | да |
| База мест `data/kb/places.jsonl` | ответы помощника, карта | собрана командой из источников выше; источник и дата — в каждой записи | — |
| Поездки, вопросы, учебные графы, `data/mitigations.csv` | тесты, оценка, меры | подготовлены командой с помощью AI-агентов (§4); синтетические данные помечены `synthetic: true` | — |

Выведенные значения не являются подтверждёнными фактами: покрытие дороги у 107 199 из 121 591 рёбер присвоено по классу дороги, `requires_4wd=false` означает только отсутствие разметки, покрытие связи — модель с низкой уверенностью. Переводы и тексты на kk/ru/en человеком не проверены. Правила посещения сакральных объектов не заполнены: официального источника в базе нет.

## 2. Модели, используемые во время работы

Веса не хранятся в Git. URL с фиксированной ревизией, размер и SHA-256 записаны в [`data/manifests/models.json`](data/manifests/models.json).

| Модель | Назначение и способ получения | Лицензия | Лицензия проверена |
|---|---|---|---|
| [Gemma 4 E2B Instruct](https://huggingface.co/unsloth/gemma-4-E2B-it-GGUF) (Google DeepMind), GGUF Q4_K_M, конверсия Unsloth, 3 106 738 272 байта | офлайн-чат в приложении, модель по умолчанию. Пользователь скачивает её в приложении; в APK и офлайн-пакет не входит | [Apache-2.0](https://ai.google.dev/gemma/docs/gemma_4_license) | по ссылке |
| [Qwen3.5 2B](https://huggingface.co/unsloth/Qwen3.5-2B-GGUF) (команда Qwen, Alibaba Cloud), GGUF Q4_K_M, конверсия Unsloth, 1 280 835 840 байт | офлайн-чат, облегчённый вариант; скачивается в приложении | [Apache-2.0](https://huggingface.co/Qwen/Qwen3.5-2B/blob/15852e8c16360a2fea060d615a32b45270f8a8fc/LICENSE) | по ссылке |
| [Qwen3.5 0.8B](https://huggingface.co/unsloth/Qwen3.5-0.8B-GGUF) (команда Qwen, Alibaba Cloud), GGUF Q4_K_M, конверсия Unsloth, 532 517 120 байт | офлайн-чат, мини-вариант для телефонов с 3–4 ГБ памяти; скачивается в приложении | [Apache-2.0](https://huggingface.co/Qwen/Qwen3.5-0.8B) | по ссылке |
| [BAAI/bge-m3](https://huggingface.co/BAAI/bge-m3), ONNX q8 из [Xenova/bge-m3](https://huggingface.co/Xenova/bge-m3) | эмбеддинги поиска в CLI; в офлайн-пакете, в Docker — по выбору | MIT | по ссылке |
| [intfloat/multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small), ONNX q8 из [Xenova/multilingual-e5-small](https://huggingface.co/Xenova/multilingual-e5-small) | эмбеддинги поиска на Android; в офлайн-пакете | MIT | по ссылке |
| Claude через [Anthropic Messages API](https://platform.claude.com/docs/en/api/messages/create), `claude-haiku-5-5` (по умолчанию) или `claude-sonnet-5-5` | **необязательная** онлайн-переформулировка готового офлайн-ответа в приложении. Выключена, пока пользователь не включит её и не введёт **свой** ключ. CLI `safetrip` её не использует | коммерческий сервис на условиях Anthropic; запросы оплачивает владелец ключа | — |

Тексты MIT для BGE-M3 и e5-small поставляются в каталоге `licenses/` пакета. Онлайн-режим проверен только модульными тестами: запрос к настоящему API при проверке 30.11 не отправлялся.

**Только исследования и сравнение, в продукт не входят:** Qwen3-1.7B и Qwen2.5-1.5B-Instruct (GGUF), а также кандидаты офлайн-чата, измеренные на ПК: Qwen3.5 4B, Qwen3 4B, Gemma 3 4B, Gemma 3n E2B, Llama 3.2 3B, Phi-4-mini ([таблица и лицензии](progress/LLM-DEVICE.md)). ISSAI KazLLM и Sherkala не используются ([почему](docs/technology_evaluation.md)).

## 3. Программные компоненты

Здесь перечислены прямые зависимости. Полный список транзитивных npm-пакетов с точными версиями — [`package-lock.json`](package-lock.json) (386 пакетов, у каждого указана лицензия: в основном MIT, ISC, Apache-2.0 и BSD; MPL-2.0 только у сборочного `lightningcss`). Отдельный аудит транзитивных зависимостей Gradle не проводился.

### Ядро и CLI

| Компонент | Лицензия | Лицензия проверена |
|---|---|---|
| Node.js 24, базовый образ Docker `node:24-bookworm-slim` (Debian) | MIT и лицензии компонентов образа | нет |
| `onnxruntime-web`, `onnxruntime-common` 1.21.0; `onnxruntime-node` 1.21.0 | MIT | да |
| `@huggingface/tokenizers` 0.2.0 | Apache-2.0 | да |
| `node-llama-cpp` 3.22.4 (экспериментальный путь, `ai.llm=false`); бинарные пакеты `@node-llama-cpp/*` попадают в Docker-образ | MIT | да; бинарные пакеты — нет |

### Android-приложение

| Компонент | Назначение | Лицензия | Лицензия проверена |
|---|---|---|---|
| Capacitor 8.6.3 (`@capacitor/core`, `android`, `cli`), Apache Cordova framework 14.0.1 | оболочка приложения | MIT; Cordova — Apache-2.0 | да |
| React, React DOM 19.3 | интерфейс | MIT | да |
| MapLibre GL JS 6.20 | карта | BSD-3-Clause | да |
| `pmtiles` 4.5, `@protomaps/basemaps` 5.7 | чтение и стиль карты | BSD-3-Clause | да |
| [Lucide](https://lucide.dev/) (`lucide-react` 1.70.0) | значки интерфейса | ISC | да |
| [Mapbox Maki](https://github.com/mapbox/maki) (`@mapbox/maki` 8.2.0) | значки объектов карты | CC0-1.0 | да |
| [Temaki](https://github.com/rapideditor/temaki) (`@rapideditor/temaki` 5.13.0) | значок обрыва | CC0-1.0 | да |
| [Golos Text](https://github.com/googlefonts/golos-text) (`@fontsource-variable/golos-text` 5.3), © The Golos Text Project Authors | шрифт интерфейса, офлайн в APK | [SIL OFL 1.1](https://openfontlicense.org) | да |
| [llamatik](https://github.com/ferranpons/llamatik) `library-android` 1.10.1 | запуск GGUF на телефоне | Apache-2.0 (Maven POM) | да |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) и ggml (внутри llamatik; на ПК — для оценки моделей) | выполнение LLM | MIT (в репозитории есть сторонний код под MIT и public domain) | да |
| `libwhisper.so` (whisper.cpp) и `libomp.so` из AAR llamatik | попадают в APK вместе с llamatik; распознавание речи приложение не использует | MIT; libomp — Apache-2.0 с исключением LLVM | нет |
| ONNX Runtime Android 1.32.0 (`com.microsoft.onnxruntime`) | эмбеддинги на телефоне | MIT | да |
| [QuickJS](https://bellard.org/quickjs/) через `io.github.dokar3:quickjs-kt` 1.0.19 | фоновый агент поездки | quickjs-kt — Apache-2.0 (Maven POM); QuickJS — MIT | обёртка — да; QuickJS — нет |
| AndroidX (AppCompat 1.7.1, CoordinatorLayout 1.3.0, SplashScreen 1.2.0, WorkManager 2.11.0), Kotlin 2.4.21, kotlinx-coroutines 1.11.0 | платформа | Apache-2.0 | да |

### Разработка, тесты и сборка

| Компонент | Лицензия | Лицензия проверена |
|---|---|---|
| TypeScript 7.0.2, `playwright-core` 1.65 (E2E) | Apache-2.0 | да |
| `fast-check` 4.11.0, `@types/*`, Vite 8, esbuild 0.28.2, `quickjs-emscripten` 0.32.0 | MIT | да |
| Gradle 9.4.1, Android Gradle Plugin 9.2.0, Android SDK, JDK 21 | Apache-2.0 / условия Android SDK и дистрибутива JDK | нет |
| Docker Desktop (Engine 29.9.2), BuildKit; Git | условия поставщиков | нет |
| Python 3.14 (`tools/eval`, `tools/oracle`, подготовка данных); в Docker-образ не входит | PSF | нет |
| `serialport` (диагностика OBD на ноутбуке, `research/obd-probe`), `@huggingface/transformers` и прочее в `research/` | MIT / Apache-2.0 по пакетам | нет |

### Подготовка данных (Python, только при сборке)

Версии закреплены в `tools/data/geo/requirements.lock` и `requirements-terrain.lock`.

| Пакет | Лицензия | Лицензия проверена |
|---|---|---|
| `osmium` (pyosmium) | BSD-2-Clause | да |
| `shapely` (включает GEOS под LGPL 2.1) | BSD-3-Clause | да |
| `pyproj` | MIT | да |
| [go-pmtiles](https://github.com/protomaps/go-pmtiles) (CLI `pmtiles`) | BSD-3-Clause | да |
| `rasterio` / GDAL, `contourpy`, `pillow`, `pmtiles`, `mapbox-vector-tile`, `numpy`, `requests` и их зависимости (`affine`, `attrs`, `certifi`, `charset-normalizer`, `click`, `click-plugins`, `cligj`, `idna`, `protobuf`, `pyclipper`, `pyparsing`, `urllib3`) | см. PyPI | нет |

### Алгоритмы

Восход и закат — собственная реализация по формулам NOAA Solar Calculator. Маршрутизация — Dijkstra с лексикографическим выбором. BMSSP — собственная исследовательская реализация по опубликованной статье, по умолчанию не используется ([отчёт](docs/research/R7_bmssp.md)). Чтение автомобиля — стандартные команды ELM327 только на чтение.

## 4. AI-инструменты, использованные при разработке

| Инструмент | Для чего |
|---|---|
| **Claude Code** (Anthropic; модели Claude Opus и Claude Sonnet) | агенты-программисты: оркестрация, исследования, код, тесты, данные и тексты проекта, документы, ревью |
| **Codex** (OpenAI; модель gpt-6.2-sol) | агенты-программисты: код и исследования в части потоков |
| **T3 Code** | среда, в которой запускались и координировались оба агента |

Агенты участвовали в подготовке кода, базы мест, переводов на kk/ru/en, синтетических поездок, наборов вопросов с эталонами и этой документации. **Проверка переводов и записей базы человеком не проводилась** (статусы `machine_translated` / `needs_review`). Распределение по потокам — [docs/agent_assignments.md](docs/agent_assignments.md), ход работы — `progress/`. Доступ к инструментам — по подпискам; их стоимость и инструменты для видео и презентации пользователь указывает в [SUBMISSION.md](SUBMISSION.md).

**AI во время работы продукта:** BGE-M3 и multilingual-e5-small (поиск, локально), Gemma 4 E2B, Qwen3.5 2B и Qwen3.5 0.8B (чат в приложении, локально, после скачивания), по выбору пользователя — Claude API (онлайн, свой ключ). `safetrip assess` и `ask` работают без сети и внешних AI-сервисов (`docker run --network none`); генеративная модель в них выключена (`ai.llm=false`, `ai.online=false` в `config/features.json`).

## 5. Краткий список для презентации

- **Данные:** Википедия и Wikivoyage (CC BY-SA 4.0); OpenStreetMap (ODbL); Protomaps basemap; Copernicus DEM GLO-30; EOxCloudless 2016 (CC BY 4.0); Open-Meteo и ERA5 (CC BY 4.0); Wikidata (CC0); UNESCO, gov.kz и другие процитированные страницы; сообщения о связи lada.kz, gov.kz, inaktau.kz.
- **Модели:** Gemma 4 E2B, Qwen3.5 2B и 0.8B (Apache-2.0); BGE-M3 и multilingual-e5-small (MIT); по выбору Claude API.
- **Библиотеки:** llama.cpp через llamatik, ONNX Runtime, QuickJS, Capacitor, React, MapLibre, PMTiles, Lucide (ISC), Maki и Temaki (CC0), Golos Text (OFL), Node.js, TypeScript.
- **AI при разработке:** Claude Code (Claude Opus и Sonnet), Codex (OpenAI) в T3 Code.
