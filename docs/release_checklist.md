# Сборка и проверка Remiel

Для CLI нужны Node.js 24, Python 3 и Docker с BuildKit. Для Android также нужны JDK 21, Android SDK с платформой 37 и исходные карты. Все команды выполняются из корня репозитория. Локальные модели, карты и оригинальные материалы можно держать в каталоге, указанном переменной `REMIEL_CACHE`.

## 1. Исходники и валидация

```bash
npm ci
node tools/data/geo/materialize.ts
npm run ci
python tools/oracle/freeze_val.py --check
python -m unittest discover -s tools/oracle -p 'test_*.py'
python -m unittest discover -s tools/eval -p 'test_*.py'
```

- [ ] Запустить приёмочные тесты и проверку паритета с `REMIEL_MOBILE_BUNDLE=apps/cli/test/parity-bundle.ts`. Команда `node --test --test-concurrency=1 "tests/**/*.test.ts"`.
- [ ] Запустить `npm run test:e2e -w @remiel/mobile` для сценариев в Chromium.
- [ ] Сверить [результаты валидации](../tools/eval/results/review_2026-12-01/) с исходниками, из которых собран пакет.

## 2. Docker

```bash
docker build -t remiel .
node tools/package/src/docker-smoke.ts --image remiel
```

- [ ] Проверить T-001 и Q-001 при `--network none --cpus 4 --memory 8g`.
- [ ] Замерить на конкурсном образе полное время партии, делённое на число записей. Лимиты 5 c для `assess` и 15 c для `ask`.
- [ ] Для сборки с BGE-M3 отдельно проверить холодный одиночный вопрос. Репетиция на загруженной машине показала отдельные запуски свыше 15 с. Основная инструкция использует лексическую сборку.

## 3. APK

Полная сборка содержит четыре архива `.pmtiles` из `$REMIEL_CACHE/build/geo`. В APK храните их без ZIP-сжатия, чтобы чтение диапазонов шло напрямую. Проверенная репетиционная сборка занимала 539 864 143 байта (около 515 МиБ). На 225 плитках новая упаковка сохранила пиксели, но увеличила медиану декодирования на ПК со 180 до 240 мс. Для поставки используется исходный WebP.

```powershell
$env:REMIEL_CACHE = (Resolve-Path .cache).Path
powershell -ExecutionPolicy Bypass -File apps/mobile/plugins/build-apk.ps1
Push-Location apps/mobile/android
try { .\gradlew.bat assembleRelease --console=plain } finally { Pop-Location }
powershell -ExecutionPolicy Bypass -File apps/mobile/plugins/sign-release.ps1 -Unsigned apps/mobile/android/app/build/outputs/apk/release/app-release-unsigned.apk
```

- [ ] Проверить подпись через `apksigner verify` и записать размер, SHA-256 файла и сертификата.
- [ ] Проверить наличие всех четырёх архивов, графа, базы и пакета фонового агента в APK.
- [ ] Провести [проверку на телефоне](android_device_checklist.md) в режиме полёта. Проверить карту, расчёт, ссылки, SOS и контрольное время после перезапуска.
- [ ] Сохранить копию подписанного APK вместе с записанным SHA-256. Ключ подписи и файл его настроек хранятся в локальном закрытом кэше.

## 4. Офлайн-пакет

```bash
node tools/package/src/stage-assets.ts --out dist/assets --clean
node tools/package/src/cli.ts build --release --assets dist/assets --apk path/to/remiel-release.apk
```

Если файлы моделей отсутствуют, для загрузки используйте `--fetch` при подготовке. Строгая сборка требует чистого дерева Git, даты данных и полного комплекта ресурсов. [Проверка и размещение архива](hosting.md)

- [ ] Сверить `manifest.json`, `SHA256SUMS` и контрольную сумму скачиваемого архива.
- [ ] Проверить, что учтённый распакованный размер не превышает 4 000 000 000 байт.
- [ ] Записать ссылку на код, архив и его SHA-256 в [SUBMISSION.md](../SUBMISSION.md).
- [ ] Сверить доступ жюри, демо-видео до трёх минут и презентацию. Включить [список компонентов и инструментов](../THIRD_PARTY.md) и подтвердить отправку на платформе.
