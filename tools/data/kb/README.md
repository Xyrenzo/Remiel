# База знаний: сборка `data/kb/places.jsonl`

Формат описан в `packages/contracts/src/kb.ts` (одна запись на строку). Сборка идёт офлайн и детерминирована.

```
python tools/data/kb/extract_osm.py <kazakhstan-261127.osm.pbf> data/kb/raw/osm_pois.json      # SHA-256 PBF проверяется
python tools/data/kb/fetch_wikidata.py data/kb/raw/osm_pois.json data/kb/raw/wikidata.json    # нужна сеть, только при подготовке
python -X utf8 tools/data/kb/build_kb.py --roads <geo/roads.geojson>                          # без --roads привязки к графу = null
node tools/data/kb/validate.ts
```

- `curated.py`, `curated_extra.py` содержат вручную написанные записи с источниками. Правила посещения сакральных мест добавляются только из официального, правового или ЮНЕСКО-источника. Сейчас таких нет, поэтому поля `rules` отсутствуют.
- `auto.py` строит записи только из тегов OSM: населённые пункты, АЗС, вода, медицина, пожарные части, полиция, размещение. Телефоны из OSM не копируются: контакты берутся только из официальных источников.
- Привязка к графу: ближайший узел самой большой связной компоненты не дальше 1000 м, иначе `node_id: null`. `graph_sha256` фиксирует версию графа. После пересборки графа KB нужно пересобрать.
- Пометка «(около X)» в названиях рассчитана по расстоянию по прямой и не взята из источника.
- Ни один текст не проверен человеком. `needs_review` стоит на русских текстах и названиях из OSM и Wikidata, `machine_translated` на переводах kk и en.
- Лицензии: OSM под ODbL 1.0 (производная база распространяется под ODbL), Wikidata под CC0, описание ЮНЕСКО под CC BY-SA IGO 3.0. Из gov.kz и СМИ пересказаны факты со ссылкой.

Листы проверки для пользователя (исходники других потоков только читаются):

```
node tools/data/kb/review_sheet.ts   # docs/kb_review_batch1.md
node tools/data/kb/l10n_export.ts    # docs/l10n_review.csv (замечания: l10n_notes.json)
```

- Если меняется текст любого поля KB, нужно обновить векторы в `data/kb/dense_index.*.json`: загрузчик отклоняет весь индекс, если хотя бы один фрагмент не совпадает с KB (`buildDenseIndex` из `@remiel/ai`).
