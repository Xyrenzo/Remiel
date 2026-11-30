# Release Checklist — утро 01.12 (сдача до 12:00 UTC+5)

Контрольные точки: feature freeze **01.12 03:00** → верификация **06:00** → релиз готов **09:00** → code freeze **10:00** → сдача **11:00**. Время брать из `date`. Публикацию, push и видимость репозитория выполняет только пользователь.

Команды — из корня основного репозитория `C:\Users\kwezz\.t3\projects\remiel`. Нужны Node.js 24, Python 3, JDK 21, Android SDK (платформа 37), запущенный Docker и общий кэш `.cache/` (модели, `build/geo/*.pmtiles`, ключ подписи; другой путь — `REMIEL_CACHE`). Перед APK и Docker проверьте свободное место на диске (раньше сборки падали из-за нехватки).

**Порядок важен.** Сначала весь код и документы, затем сжатие истории (последняя операция с историей, перед push пользователя), затем сборка из сжатого коммита, чтобы хеш в `manifest.json` пакета существовал в опубликованной истории.

## 0. Репетиция 30.11 (20:14–20:45) и что учесть утром

Пройдено на `38085c5`: `final-rebuild.ts` (3 мин 16 с с готовым кэшем Docker) → `FINAL REBUILD OK`; повтор с `--skip-docker` на коммите README; обычная сборка в отдельном клоне; val в обоих образах. Подробно — `progress/S13-REL.md`.

- **Диск:** за репетицию свободное место упало с 40 до 14 ГБ (`dist/` и кэш Docker; в этот же период машину использовали другие задачи). До начала проверьте, что свободно не меньше 20 ГБ (оценка). Можно удалить `dist/` прежних репетиций.
- **Время:** `ask` с BGE-M3 на загруженной машине превышал 15 с на одиночном вопросе (11 из 45 запусков, до 36,3 с); `assess` один раз занял 5,02 с. Замерять на свободной машине без эмулятора и параллельных сборок.
- **Решение оркестратора (30.11 ~21:00):** конкурсный Docker-образ по умолчанию — **обычная сборка без BGE-M3** (поиск по ключевым словам: детерминирован, ask ~2 с на холодный вопрос). BGE-M3 даёт +2/63 на test, но на загруженной машине одиночный холодный ask превышал лимит ТЗ 15 с (11 из 45). Образ с BGE-M3 выпускать основным только если утром на свободной машине **все** холодные ask с загрузкой модели ≤ 8 с (запас ×2); иначе он — дополнительный, с пометкой в README.
- В пакет входит только одна APK (`--apk`, путь `app/remiel.apk`): передавать подписанную release. Debug APK при необходимости загрузить отдельным файлом релиза (меньше 2 GiB).
- `tools/eval/results/answers_val.jsonl` в репозитории отличается от текущего выхода CLI (15 строк из 81); `assess_val.jsonl` совпадает. Решить до заморозки.

## 1. Заморозить содержимое
- [ ] Все потоки влиты в `master`, `git status` пуст. README и `THIRD_PARTY.md` входят в пакет, их правки делаются **до** сборки.
- [ ] Если изменились граф или `data/mitigations.csv`: `evaluate.py` на val совпадает с метками, затем новая запись в `repins` обоих манифестов (дата, причина, проверка). Эталоны и вопросы не менять.
- [ ] Если менялся помощник: обновить метрики в README и `SUBMISSION.md` или явно оставить подпись с коммитом, на котором они получены. Test не использовать для настройки.

## 2. Проверки
- [ ] `npm ci`, `node tools/data/geo/materialize.ts`
- [ ] `npm run ci`
- [ ] `node --test --test-concurrency=1 "tests/**/*.test.ts"` (включает AT-01…AT-18)
- [ ] `npm test -w @remiel/package-tool`
- [ ] `npm run test:e2e -w @remiel/mobile`
- [ ] `python -m unittest discover -s tools/oracle -p "test_*.py"` и `python -m unittest discover -s tools/eval -p "test_*.py"`
- [ ] `python tools/oracle/freeze_val.py --check` и `… --check --split test`
- [ ] `python tools/eval/evaluate.py --split val --skip ask --cli "node apps/cli/src/main.ts" --region-graph data/geo/roads.geojson --out dist/val-assess.json`

## 3. Сжатие истории

Скрипт одобрен пользователем и лежит вне Git: `.cache/condense-history.sh`. Он создаёт (или перезаписывает) ветку `preview/clean-history` из `master`; сам `master` не меняет и ничего не отправляет.

```bash
bash .cache/condense-history.sh master preview/clean-history
```

- [ ] В выводе `TREE IDENTICAL to master`, последняя цифра (строки `Co-Authored-By`) — `0`.
- [ ] `git log --stat preview/clean-history` просмотрен: нет секретов, ключей, APK и крупных файлов.
- [ ] Чистый клон ветки в пустой каталог: `git clone --single-branch --branch preview/clean-history <репозиторий> <каталог>`, там `npm ci`, `materialize.ts`, `npm run ci`, корневые тесты и обе проверки заморозки. Копия базы val лежит в `tools/eval/snapshots/`, старые коммиты для этого не нужны.
- [ ] Переключиться на `preview/clean-history`; все следующие шаги выполняются на ней.
- [ ] После этого шага скрипт повторно не запускать, если уже записаны хеши сборки: новые коммиты изменят сжатую историю. Если потребовалась правка кода — вернуться к шагу 1 и пройти всё заново.

## 4. APK: debug и подписанный release

Одновременно — только одна сборка Gradle. PowerShell:

```powershell
# debug: веб-интерфейс, cap sync, агент, карты
powershell -ExecutionPolicy Bypass -File apps\mobile\plugins\build-apk.ps1 -Clean

# release: после debug-скрипта (он уже собрал веб-часть и выполнил cap sync); нужен JDK 21 в JAVA_HOME
Push-Location apps\mobile\android
.\gradlew.bat assembleRelease --console=plain
Pop-Location
Copy-Item apps\mobile\android\app\build\outputs\apk\release\app-release-unsigned.apk .cache\build\S7-ANDROID\remiel-release-unsigned.apk -Force
powershell -ExecutionPolicy Bypass -File apps\mobile\plugins\sign-release.ps1
```

- [ ] Результат: `.cache\build\S7-ANDROID\remiel-debug.apk` и `remiel-release.apk`. Записать размер и SHA-256 обоих. APK, собранные до финального коммита, не использовать.
- [ ] `apksigner verify` в выводе `sign-release.ps1`; SHA-256 сертификата совпадает с указанным ниже.
- [ ] В release APK есть четыре архива `assets/public/tiles/*.pmtiles`.
- [ ] **Пользователь:** установить на телефон; режим полёта → изменить условие → пересчёт, вопрос → открыть источник, SOS ≤ 160 и статус «Подготовлено к отправке», контрольное время сохраняется после перезапуска; дата данных и предупреждение видны; карты; загрузка и офлайн-генерация LLM ([чек-лист Android](android_device_checklist.md)). Результат записать честно; что не проверено — так и назвать.

## 5. Docker и офлайн-пакет

Одна команда (с чистым деревом Git; повторить после каждой новой APK):

```bash
node tools/package/src/final-rebuild.ts --apk .cache/build/S7-ANDROID/remiel-release.apk
```

Она выполняет: граф → `stage-assets` → `docker build` с BGE-M3 → `docker-smoke.ts` (`--network none --cpus 4 --memory 8g`) → `cli.ts build --release` → SHA-256 архива и частей → распаковку в `dist/release-check/` → `cli.ts verify` → сверку APK и лимита 4 000 000 000 байт.

- [ ] Последняя строка `FINAL REBUILD OK`. Если изменилась только APK, а образ уже проверен на этом коде, добавить `--skip-docker`.
- [ ] Smoke включает поездку на региональном графе; на загруженной машине она раньше иногда занимала больше 5 с. Тогда скрипт останавливается: закрыть тяжёлые задачи, повторить и записать оба результата.
- [ ] Проверить повторно отдельно при необходимости: `node tools/package/src/docker-smoke.ts --image remiel`; `node tools/package/src/cli.ts verify dist/release-check/remiel-offline-0.1.0`.
- [ ] val внутри образа (Git Bash):

```bash
python tools/eval/evaluate.py --split val --kb data/kb/places.jsonl --workdir dist/eval-docker --out dist/val-docker.json --artifacts-dir dist/artifacts-docker --cli '["node","tools/package/src/docker-cli.ts"]'
```

- [ ] `assess` ≤ 5 с на поездку и `ask` ≤ 15 с на вопрос.
- [ ] Обычная сборка по README (`docker build -t remiel-lexical .` в чистом клоне) проходит smoke.

## 6. Документы после сборки

- [ ] Заменить в `SUBMISSION.md` **все** значения с пометкой «Репетиция, пересобрать после сжатия» (поиск по слову «Репетиция»; убрать и строку-пояснение в начале). Замеры Docker в README относятся к репетиции `38085c5`: если код изменился, повторить их **до** сборки пакета.
- [ ] В `SUBMISSION.md` перенести: коммит и дату данных из `manifest.json`, имя, размер и SHA-256 архива и частей (`dist/release/*.sha256`), `countedBytes`, размер и SHA-256 APK, замеры Docker. Не должно остаться `TODO(release)`.
- [ ] Закоммитить поверх `preview/clean-history` **только `SUBMISSION.md`** (без `Co-Authored-By`) и поставить тег. Между коммитом пакета и тегом меняются только документы. README внутри пакета не менять без пересборки.

## 7. Только пользователь

- [ ] Резервная копия ключа подписи (ниже).
- [ ] Решить: хостинг, доступ жюри, лицензия репозитория ([hosting.md](hosting.md)); при желании уточнить у EOX условия офлайн-распространения; помнить, что бесплатный API Open-Meteo — для некоммерческого использования.
- [ ] Push сжатой истории (например, `git push <remote> preview/clean-history:main` и тег). Ветки с полной историей и `agent/*` не отправлять.
- [ ] Загрузить файлы `dist/release/`, проверить ссылку и контрольные суммы из другой сети ([hosting.md](hosting.md) §6–7).
- [ ] Демо-видео ≤ 3:00.
- [ ] Презентация: архитектура, данные, сравнение с базовым вариантом, ошибки, интеграция с визит-центром Бозжыры и 112, компоненты и AI-инструменты ([THIRD_PARTY.md](../THIRD_PARTY.md) §5).
- [ ] Заполнить все `TODO(user)` в `SUBMISSION.md`.
- [ ] Загрузить на платформу до 12:00 (цель 11:00).

## Подпись release-APK (локальный ключ)

Ключ создан 30.11 и хранится только локально: `C:\Users\kwezz\.t3\projects\remiel\.cache\signing\remiel-release.jks` и `remiel-release.properties` (пароли). Папка `.cache` и файлы `*.jks` в Git не попадают. **Сделайте резервную копию обоих файлов**: без них нельзя выпустить обновление приложения с той же подписью.

- Сертификат: `CN=Remiel, O=Remiel, C=KZ`, RSA 4096, действует до 2054 года, SHA-256 `ab5b1966cb919a39ec3bb559dbffb0d2ada37e2aacd6e7bc360a1ade4e63da77`.
- `sign-release.ps1` делает zipalign, подпись v2+v3 и `apksigner verify`.
- Cleartext HTTP в release разрешён на уровне манифеста для симулятора PSP; приложение ограничивает адрес PSP частными и loopback-адресами (коммит `[ORCH] android: allow cleartext…`).
