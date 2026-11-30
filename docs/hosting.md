# Хостинг офлайн-пакета

Требование ТЗ §10: в `SUBMISSION.md` есть ссылка на скачиваемый офлайн-пакет и его SHA-256. Жюри проверяет проекты до 2 декабря (§11.1), поэтому ссылка должна открываться **с момента сдачи**.

Проверено по официальным страницам 29.11.2026. Публикацию и видимость выбирает пользователь.

## 1. Что подтверждено

### GitHub Releases

Источник: [About releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases).

| Ограничение | Формулировка в документации |
|---|---|
| Число файлов в релизе | «Up to 1000 release assets may be associated with a single release.» |
| Размер одного файла | «Each file included in a release must be under 2 GiB.» |
| Общий размер и трафик | «There is no limit on the total size of a release, nor bandwidth usage.» |
| Кто видит релизы | «Anyone with read access to a repository can view and compare releases» |

Это не лимиты Git LFS. У LFS свои квоты, и для релизных файлов мы её не используем.

### Приватный репозиторий

Источник: [About repositories](https://docs.github.com/en/repositories/creating-and-managing-repositories/about-repositories).

- «Private repositories are only accessible to you, people you explicitly share access with, and, for organization repositories, certain organization members.»
- «Public repositories are accessible to everyone on the internet.»

Для скачивания из приватного репозитория члену жюри нужен доступ к репозиторию и вход в его аккаунт GitHub. В [GitHub REST API](https://docs.github.com/en/rest/releases/assets#get-a-release-asset) операция Get a release asset требует разрешения `Contents: read` для fine-grained токена. Документация разрешает запрос без аутентификации для публичных ресурсов.

Выдать доступ можно только конкретным аккаунтам GitHub, а их логины жюри должны сообщить организаторы. По [документации](https://docs.github.com/en/get-started/learning-about-github/access-permissions-on-github) у личного репозитория всего два уровня: «repository owner» и «collaborators». Права collaborator смотрите на той же странице до приглашения. Роль Read есть у репозиториев организаций.

### Hugging Face Hub

Источники: [Storage limits](https://huggingface.co/docs/hub/storage-limits), [Repository settings](https://huggingface.co/docs/hub/repositories-settings).

| Параметр | Что написано |
|---|---|
| Бесплатное публичное хранилище | «Best-effort», с оговоркой: «Beyond the first few gigabytes, please use this resource responsibly by uploading content that offers genuine value to other users.» |
| Бесплатное приватное хранилище | 100 GB |
| Размер файла | рекомендуется < 200 GB, жёсткий предел 500 GB |
| Файлов в репозитории | рекомендуется < 100 000, в каталоге не более 10 000 |
| Приватный репозиторий | посторонние получают `404 - Repo not found` |

Скачивание публичного репозитория **без аккаунта** на прочитанных страницах не описано. Если выберете этот вариант, проверьте ссылку в приватном окне браузера.

## 2. Размер нашего пакета

Окончательный размер считает `make package` (поле `countedBytes` в `manifest.json`); измерения последней пробной сборки записаны в `SUBMISSION.md` §2. Лимит ТЗ §7 равен 4 000 000 000 байт, сборщик при превышении завершается с ошибкой.

В манифестах указаны 586 779 294 байта для комплекта BGE-M3, 135 392 016 байт для комплекта multilingual-e5-small и 10 752 684 байта для PMTiles. Экспериментальные GGUF-модели в штатную сборку пакета не входят.

2 GiB это 2 147 483 648 байт. Сборщик делит архив на части по 1 900 000 000 байт (`partSizeBytes` в `tools/package/package.config.json`), если архив больше этого. Число частей при нашем бюджете: не более трёх.

## 3. Варианты (решает пользователь)

| | A. Сделать репозиторий публичным при сдаче + Releases | B. Код приватный, отдельный публичный репозиторий только для релиза | C. Публичный репозиторий на Hugging Face |
|---|---|---|---|
| Жюри скачивает без приглашения | да | да (пакет) | да (проверить, см. выше) |
| Доступ к коду | открыт всем | нужно приглашать аккаунты жюри | нужно приглашать аккаунты жюри или открыть репозиторий |
| Лимиты | < 2 GiB на файл, ≤ 1000 файлов, без лимита объёма и трафика | те же | best-effort |
| Риски | история и все файлы становятся видимыми (раздел 4) | два репозитория, надо указать коммит кода в манифесте (сборщик это делает) | ещё один сервис и аккаунт; нужна карточка с лицензиями |

**Рекомендация:** вариант A, если после раздела 4 пользователь согласен открыть код. Это снимает зависимость от логинов жюри. Иначе вариант B для пакета и приглашения жюри в репозиторий с кодом. Вариант C оставить резервным на случай сбоя GitHub.

На 29.11 у локального репозитория **нет ни одного `git remote`**. Репозиторий на GitHub нужно создать до сдачи.

## 4. Перед тем как открывать репозиторий

Смена видимости делает код видимым всем и разрешает форки ([документация](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility)). Копии, снятые другими людьми, назад не забрать. Проверьте:

1. **Email и локальные пути.** В истории коммитов есть email автора. В нескольких документах `docs/` и результатах `research/bmssp/results/` есть пути вида `C:\Users\<имя>\…`.
2. **Чужие материалы:** `references/official_case.docx` и `.txt` (бриф организаторов); копии веб-страниц в `research/r1-geodata/sources/` (UNESCO, Geofabrik). Условия переиспользования сайта UNESCO проверить не удалось (страница вернула HTTP 403). Консервативно: убрать копии и оставить URL, дату и SHA-256.
3. **Внутренние файлы:** `references/orchestrator_prompt.md`, `references/project_context.md`, `progress/`. Учтите, что жюри вправе запросить историю разработки (§11.1).
4. **Секреты.** Поиск по шаблонам ключей и токенов в `master` 29.11 в 13:55 ничего не нашёл. Это простой поиск по регулярным выражениям, а не гарантия. Повторите его на финальном коммите.
5. **Лицензия своего кода.** В репозитории нет файла `LICENSE`. Без него публичный код виден, но права на его использование не выданы. Выбор лицензии за пользователем.

Удаление файла новым коммитом не убирает его из истории. Переписывание истории запрещено протоколом агентов и требует решения пользователя.

## 5. Лицензии содержимого пакета при распространении

| Содержимое | Лицензия | Что обязательно |
|---|---|---|
| Граф и слои из OSM | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/summary/) | атрибуция «© OpenStreetMap contributors» и указание на ODbL ([copyright](https://www.openstreetmap.org/copyright)); производную базу отдавать тоже под ODbL |
| `coverage` из OpenCelliD (если будет) | [CC BY-SA 4.0](https://docs.opencellid.org/docs/attribution) | указать OpenCelliD, дать ссылки на источник и лицензию, отметить изменения; отдельный файл |
| Wikidata | [CC0](https://www.wikidata.org/wiki/Wikidata:Licensing) (структурированные данные) | обязательств нет |
| `bge-m3`, `multilingual-e5-small` | MIT по карточкам моделей | сохранить уведомление о лицензии и авторстве. На странице ONNX-конверсии `Xenova/multilingual-e5-small` поле лицензии не указано; базовая модель под MIT |
| Тексты официальных сайтов | открытой лицензии нет | только краткий пересказ фактов со ссылкой на источник, без копий страниц |

В `manifest.json` у каждого файла записаны лицензия и атрибуция. `THIRD_PARTY.md` входит в пакет.

## 6. Публикация (выполняет пользователь)

```bash
make release                    # ci, docker build, docker test без сети, пакет
ls dist/release                 # remiel-offline-<версия>.tar.gz (или .part000…) и .sha256
```

1. Закоммитить всё. Сборщик в режиме release отказывается работать с незакоммиченными изменениями.
2. Создать релиз (веб-интерфейс GitHub → Releases → Draft a new release) с тегом на финальном коммите.
3. Загрузить архив или все его части и файл `.sha256`.
4. Вписать ссылку и SHA-256 в `SUBMISSION.md`.
5. Проверить из другой сети доступ к релизу, скачать, сверить суммы и распаковать. Для публичного релиза используйте приватное окно без входа. Для приватного релиза проверяйте доступ с приглашённого аккаунта.

`SUBMISSION.md` с контрольной суммой коммитится после сборки пакета. Укажите коммит сборки из `manifest.json` и тег, закреплённый за коммитом сдачи. Между этими коммитами меняются только документы.

## 7. Инструкция для жюри: скачать и проверить

Скачайте все файлы релиза в одну папку. Замените `0.1.0` на версию из релиза.

**Linux / macOS**

```bash
sha256sum -c --ignore-missing remiel-offline-0.1.0.sha256          # скачанные файлы
# только если архив разделён на части:
cat remiel-offline-0.1.0.tar.gz.part* > remiel-offline-0.1.0.tar.gz
sha256sum -c --ignore-missing remiel-offline-0.1.0.sha256          # собранный архив
tar -xzf remiel-offline-0.1.0.tar.gz
cd remiel-offline-0.1.0 && sha256sum -c SHA256SUMS                  # каждый файл внутри
```

На macOS для внутреннего списка используйте `shasum -a 256 -c SHA256SUMS`. Для архива и каждой части запустите `shasum -a 256 <файл>` и сравните с соответствующей строкой `.sha256`.

**Windows (cmd)**

```bat
:: только если архив разделён: перечислить все части по порядку (cmd)
copy /b remiel-offline-0.1.0.tar.gz.part000+remiel-offline-0.1.0.tar.gz.part001 remiel-offline-0.1.0.tar.gz
certutil -hashfile remiel-offline-0.1.0.tar.gz SHA256
type remiel-offline-0.1.0.sha256
tar -xzf remiel-offline-0.1.0.tar.gz
```

Хеш из `certutil` должен совпасть со строкой архива в `.sha256`. Все файлы внутри пакета можно проверить через Node 24 из клона репозитория:

```bash
node tools/package/src/cli.ts verify путь/к/remiel-offline-0.1.0
```
