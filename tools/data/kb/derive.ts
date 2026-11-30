// Facts derived from the project's own data for landmarks and key settlements: elevation (Copernicus DEM
// samples), road surface on the way from Aktau, modelled mobile coverage and reported service, and the
// nearest lodging, fuel, water and medical records by road. Every field is `basis: inferred` with a
// method; the wording says what is not confirmed. Offline and deterministic.
//
// usage: node tools/data/kb/derive.ts  (after build_kb.py and derive_elevation.py)
// writes data/kb/raw/derived.json, which build_kb.py merges into data/kb/places.jsonl.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { model, num, parse } from '../../../packages/core/src/index.ts';

type Lang = 'kk' | 'ru' | 'en';
type Text = Record<Lang, string>;
type LonLat = [number, number];
interface Place {
  id: string; type: string; names: Text; coordinates: LonLat | null;
  graph: { node_id: string | null }; flags: { key_place: boolean };
}
interface Field { text: Text; method: string; source_ids: string[]; confidence: 'medium' | 'low'; as_of?: string }
interface Source {
  id: string; kind: string; url: string; title: string; publisher: string; license: string; accessed_at: string;
}

const root = resolve(import.meta.dirname, '../../..');
const read = (path: string) => readFileSync(join(root, path));
const json = (path: string) => JSON.parse(read(path).toString('utf8'));
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const ACC = '2026-11-30';

const places: Place[] = read('data/kb/places.jsonl').toString('utf8').trim().split('\n').map(line => JSON.parse(line));
const byId = new Map(places.map(place => [place.id, place]));
const roadsRaw = gunzipSync(read('data/geo/roads.geojson.gz'));
const roadsDoc = JSON.parse(roadsRaw.toString('utf8'));
const graph = parse.parseGraph(roadsDoc);
const rawEdge = new Map<string, { highway?: string; surface_src?: string }>(
  roadsDoc.features.map((f: { properties: { id: string } }) => [String(f.properties.id), f.properties]));
const elevation = json('data/kb/raw/elevation.json');
const coverage = json('data/geo/coverage.geojson');
const reports = json('data/geo/sources/reported_coverage.json').reports as {
  id: string; url: string; date: string; publisher: string; place: string; operator: string; technology: string;
  osm?: { type: string; id: number };
}[];
const coverageCentres = new Map<string, LonLat>(coverage.features
  .filter((f: { properties: { report?: { id: string } } }) => f.properties.report)
  .map((f: { properties: { report: { id: string }; center: LonLat } }) => [f.properties.report.id, f.properties.center]));

const OSM_GRAPH: Source = {
  id: 'osm-graph', kind: 'dataset', url: 'https://download.geofabrik.de/asia/kazakhstan/kazakhstan-261127.osm.pbf',
  title: 'Project road graph (data/geo/roads.geojson) built from the OSM extract of 2026-11-27',
  publisher: 'OpenStreetMap contributors; graph by this project', license: 'ODbL 1.0', accessed_at: '2026-11-28',
};
const DEM: Source = {
  id: 'copernicus-dem', kind: 'dataset', url: 'https://copernicus-dem-30m.s3.amazonaws.com/readme.html',
  title: 'Copernicus DEM GLO-30', publisher: 'European Union and ESA',
  license: 'Copernicus DEM licence: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved',
  accessed_at: '2026-11-29',
};
const COVERAGE_MODEL: Source = {
  id: 'coverage-model', kind: 'dataset', url: 'https://www.openstreetmap.org/copyright',
  title: 'Project coverage model data/geo/coverage.geojson (settlement buffers, OSM towers with DEM shadow, reported places)',
  publisher: 'This project, from OpenStreetMap and Copernicus DEM', license: 'ODbL 1.0', accessed_at: ACC,
};

// ---------------------------------------------------------------- geometry and routing
const R_KM = 6371.0088;
const rad = Math.PI / 180;
function straightKm(a: LonLat, b: LonLat): number {
  const x = (b[0] - a[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad);
  return Math.hypot(x, (b[1] - a[1]) * rad) * R_KM;
}

class Heap<T> {
  private keys: number[] = [];
  private values: T[] = [];
  get size() { return this.keys.length; }
  push(key: number, value: T) {
    let i = this.keys.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent]! <= key) break;
      this.keys[i] = this.keys[parent]!;
      this.values[i] = this.values[parent]!;
      i = parent;
    }
    this.keys[i] = key;
    this.values[i] = value;
  }
  pop(): [number, T] {
    const top: [number, T] = [this.keys[0]!, this.values[0]!];
    const key = this.keys.pop()!;
    const value = this.values.pop()!;
    const n = this.keys.length;
    if (n) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && this.keys[child + 1]! < this.keys[child]!) child++;
        if (this.keys[child]! >= key) break;
        this.keys[i] = this.keys[child]!;
        this.values[i] = this.values[child]!;
        i = child;
      }
      this.keys[i] = key;
      this.values[i] = value;
    }
    return top;
  }
}

/** One-source shortest paths over directed edges. `weight` is in nano-km. Returns cost and the entering edge. */
function paths(from: string, weight: (edge: number) => number | null) {
  const cost = new Map<string, number>([[from, 0]]);
  const via = new Map<string, number>();
  const heap = new Heap<string>();
  heap.push(0, from);
  while (heap.size) {
    const [d, node] = heap.pop();
    if (d !== cost.get(node)) continue;
    for (const edge of graph.out.get(node) ?? []) {
      const w = weight(edge);
      if (w === null) continue;
      const next = graph.edges[edge]!.to;
      const total = d + w;
      const old = cost.get(next);
      if (old === undefined || total < old) {
        cost.set(next, total);
        via.set(next, edge);
        heap.push(total, next);
      }
    }
  }
  return { cost, via };
}
const length = (edge: number) => graph.lenNkm[edge] ?? null;
const paved = (edge: number) => graph.edges[edge]!.surface === 'asphalt';

function edgesTo(tree: ReturnType<typeof paths>, from: string, to: string): number[] | null {
  const edges: number[] = [];
  for (let node = to; node !== from;) {
    const edge = tree.via.get(node);
    if (edge === undefined) return null;
    edges.push(edge);
    node = graph.edges[edge]!.from;
  }
  return edges.reverse();
}

const aktau = byId.get('np-aktau')!.graph.node_id!;
const shortest = paths(aktau, length);
// Fewest unpaved kilometres first, then the shorter route.
const mostPaved = paths(aktau, edge => {
  const w = length(edge);
  return w === null ? null : paved(edge) ? w : w * 1000;
});

/** The nodes of the largest strongly reachable network: those reachable from Aktau. */
const network = [...shortest.cost.keys()].map(id => ({ id, at: graph.nodes.get(id)?.coordinates as LonLat | undefined }))
  .filter((node): node is { id: string; at: LonLat } => Boolean(node.at));
function nearestNode(at: LonLat) {
  let best = network[0]!;
  let distance = Infinity;
  for (const node of network) {
    const d = straightKm(at, node.at);
    if (d < distance || (d === distance && node.id < best.id)) { best = node; distance = d; }
  }
  return { node: best.id, gapKm: distance };
}

// ---------------------------------------------------------------- wording
const km = (nkm: number) => String(num.kmRounded1(nkm));
const oneDecimal = (value: number) => String(Math.round(value * 10) / 10);

function surfaceSplit(edges: readonly number[]) {
  const total = { asphalt: 0, gravel: 0, dirt: 0, offroad: 0, assumed: 0, length: 0, track: 0 };
  for (const i of edges) {
    const edge = graph.edges[i]!;
    const w = length(i)!;
    total[edge.surface!] += w;
    total.length += w;
    const raw = rawEdge.get(edge.id);
    if (raw?.surface_src === 'highway_default') total.assumed += w;
    if (raw?.highway === 'track') total.track += w;
  }
  return total;
}

/** Length and kind of the unbroken unpaved stretch that ends at the destination. */
function unpavedTail(edges: readonly number[]) {
  let nkm = 0;
  for (let i = edges.length - 1; i >= 0 && !paved(edges[i]!); i--) nkm += length(edges[i]!)!;
  const last = edges.length ? graph.edges[edges.at(-1)!]! : undefined;
  return { nkm, surface: last?.surface ?? null, highway: last ? rawEdge.get(last.id)?.highway : undefined };
}

const surfaceName: Record<string, Text> = {
  asphalt: { ru: 'асфальт', kk: 'асфальт', en: 'asphalt' },
  gravel: { ru: 'гравий', kk: 'қиыршық тас', en: 'gravel' },
  dirt: { ru: 'грунт', kk: 'топырақ жол', en: 'dirt' },
  offroad: { ru: 'бездорожье', kk: 'жолсыз жер', en: 'off-road' },
};

function roadText(place: Place): Field | undefined {
  const own = place.graph.node_id;
  const snap = own ? { node: own, gapKm: straightKm(place.coordinates!, graph.nodes.get(own)!.coordinates as LonLat) } :
    nearestNode(place.coordinates!);
  const route = model.graphRouter.lexShortest(graph, aktau, snap.node);
  if (!route.ok) return undefined;
  const parts = surfaceSplit(route.edges);
  let drive = 0;
  for (const i of route.edges) drive += num.driveNs(length(i)!, graph.edges[i]!.surface!);
  const minutes = num.minutesRounded(drive);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const pavedEdges = edgesTo(mostPaved, aktau, snap.node)!;
  const best = surfaceSplit(pavedEdges);
  const unpavedBest = best.length - best.asphalt;
  const unpaved = parts.length - parts.asphalt;
  const assumed = Math.round((parts.assumed / parts.length) * 100);
  const tail = unpavedTail(route.edges);
  const gap = oneDecimal(snap.gapKm);
  const far = snap.gapKm >= 0.2;
  const duration = (h: string, m: string) => (hours ? `${hours} ${h} ${rest} ${m}` : `${rest} ${m}`);
  const split = (lang: Lang) => (['asphalt', 'gravel', 'dirt', 'offroad'] as const).filter(s => num.kmRounded1(parts[s]) > 0)
    .map(s => `${surfaceName[s]![lang]} ${km(parts[s])} ${lang === 'en' ? 'km' : 'км'}`).join(', ');
  const unpavedAny = num.kmRounded1(unpaved) > 0;
  const bestUnpaved = num.kmRounded1(unpavedBest) > 0;
  const tailLong = num.kmRounded1(tail.nkm) > 0;
  const tailTrack = tail.highway === 'track';

  const ru = [
    'По данным OSM (расчёт по дорожному графу, на местности не проверено).',
    `Кратчайший маршрут от Актау ${own ? 'до ближайшей к точке дороги' : 'до ближайшего узла дорожной сети'} — ${km(parts.length)} км, около ${duration('ч', 'мин')} по условным скоростям: ${split('ru')}.`,
    tailLong ? `Последний участок (${km(tail.nkm)} км) — не асфальт${tailTrack ? ', грунтовая колея (OSM track)' : ''}.` :
      'Последний участок по данным OSM — асфальт.',
    unpavedAny && bestUnpaved ? `Даже на маршруте с наименьшей долей грунта остаётся ${km(unpavedBest)} км без асфальта (весь маршрут ${km(best.length)} км).` :
      unpavedAny ? `Есть маршрут по асфальту длиной ${km(best.length)} км.` : '',
    assumed > 0 ? `Для ${assumed} % длины покрытие не отмечено в OSM и принято по типу дороги.` : '',
    far ? `${own ? 'Дорога графа проходит в' : 'Ближе 1 км к точке дороги в графе нет: от ближайшего узла сети до точки'} ${gap} км по прямой${own ? ' от точки' : ''}.` : '',
    'Пригодность для легкового автомобиля не подтверждена; состояние дороги, особенно после дождя, неизвестно.',
  ];
  const en = [
    'From OSM data (road-graph calculation, not checked on the ground).',
    `The shortest route from Aktau ${own ? 'to the road nearest the point' : 'to the nearest node of the road network'} is ${km(parts.length)} km, about ${duration('h', 'min')} at assumed speeds: ${split('en')}.`,
    tailLong ? `The last stretch (${km(tail.nkm)} km) is unpaved${tailTrack ? ', a dirt track (OSM track)' : ''}.` :
      'According to OSM the last stretch is asphalt.',
    unpavedAny && bestUnpaved ? `Even the route with the least unpaved distance keeps ${km(unpavedBest)} km without asphalt (${km(best.length)} km in total).` :
      unpavedAny ? `There is an all-asphalt route of ${km(best.length)} km.` : '',
    assumed > 0 ? `For ${assumed} % of the length the surface is not tagged in OSM and is assumed from the road class.` : '',
    far ? (own ? `The graph road passes ${gap} km from the point in a straight line.` :
      `The graph has no road within 1 km of the point: it is ${gap} km in a straight line from the nearest network node.`) : '',
    'Suitability for a passenger car is not confirmed; the road condition, especially after rain, is unknown.',
  ];
  const kk = [
    'OSM дерегі бойынша (жол графымен есептелген, жергілікті жерде тексерілмеген).',
    `Ақтаудан ${own ? 'нүктеге ең жақын жолға' : 'жол желісінің ең жақын түйініне'} дейінгі ең қысқа бағыт — ${km(parts.length)} км, шартты жылдамдықпен шамамен ${duration('сағ', 'мин')}: ${split('kk')}.`,
    tailLong ? `Соңғы бөлік (${km(tail.nkm)} км) асфальт емес${tailTrack ? ', топырақ жол ізі (OSM track)' : ''}.` :
      'OSM бойынша соңғы бөлік асфальт.',
    unpavedAny && bestUnpaved ? `Асфальтсыз бөлігі ең аз бағытта да ${km(unpavedBest)} км асфальтсыз жол қалады (бағыт ${km(best.length)} км).` :
      unpavedAny ? `Толық асфальтпен жүретін ${km(best.length)} км бағыт бар.` : '',
    assumed > 0 ? `Ұзындықтың ${assumed} %-ында жол жабыны OSM-де белгіленбеген, жол түріне қарай алынған.` : '',
    far ? (own ? `Графтағы жол нүктеден түзу сызықпен ${gap} км жерде өтеді.` :
      `Графта нүктеден 1 км шегінде жол жоқ: ең жақын желі түйінінен нүктеге дейін түзу сызықпен ${gap} км.`) : '',
    'Жеңіл автомобильмен жүруге жарамдылығы расталмаған; жолдың жағдайы, әсіресе жаңбырдан кейін, белгісіз.',
  ];
  const join_ = (lines: string[]) => lines.filter(Boolean).join(' ');
  return {
    text: { ru: join_(ru), kk: join_(kk), en: join_(en) },
    method: 'derive.ts: lexicographic shortest path from the Aktau node (same router and speeds as safetrip ask), a second search minimizing unpaved length, surface and highway attributes of data/geo/roads.geojson.',
    source_ids: ['osm-graph'], confidence: 'low',
  };
}

function elevationText(place: Place): Field | undefined {
  const found = elevation.places[place.id];
  if (!found) return undefined;
  const { point_m: point, min_m: low, max_m: high } = found;
  const signed = (v: number) => (v < 0 ? `−${-v}` : String(v));
  const radius = elevation.radius_m;
  return {
    text: {
      ru: `По модели рельефа Copernicus DEM GLO-30 высота в точке, отмеченной на карте, — около ${signed(point)} м относительно уровня моря; в радиусе ${radius} м значения модели — от ${signed(low)} до ${signed(high)} м. Это расчёт по модели поверхности с ячейкой 30 м, а не измеренная высота объекта.`,
      kk: `Copernicus DEM GLO-30 жер бедері моделі бойынша картада белгіленген нүктенің биіктігі теңіз деңгейіне қатысты шамамен ${signed(point)} м; ${radius} м радиуста модель мәндері ${signed(low)} мен ${signed(high)} м аралығында. Бұл 30 м ұяшықты бет моделінен алынған есеп, нысанның өлшенген биіктігі емес.`,
      en: `According to the Copernicus DEM GLO-30 elevation model, the height at the mapped point is about ${signed(point)} m relative to sea level; within ${radius} m the model ranges from ${signed(low)} to ${signed(high)} m. This is read from a surface model with 30 m cells, not a surveyed height of the site.`,
    },
    method: `derive_elevation.py: DEM value at the KB coordinate and min/max within ${radius} m.`,
    source_ids: ['copernicus-dem'], confidence: 'medium',
  };
}

function inRing(point: LonLat, ring: LonLat[]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
type Footprint = { model: string; polygons: LonLat[][][] };
const footprints: Footprint[] = coverage.features.map((f: {
  properties: { model: string }; geometry: { type: string; coordinates: never };
}) => ({
  model: f.properties.model,
  polygons: f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates,
}));
const covers = (footprint: Footprint, at: LonLat) => footprint.polygons.some(([outer, ...holes]) =>
  inRing(at, outer!) && !holes.some(hole => inRing(at, hole)));
/** Distance to a footprint, to its nearest vertex (footprints are densely sampled circles). */
const gapTo = (footprint: Footprint, at: LonLat) => Math.min(...footprint.polygons.flatMap(([outer]) =>
  outer!.map(vertex => straightKm(at, vertex))));

const modelName: Record<string, Text> = {
  settlement_buffer: { ru: 'зона вокруг населённого пункта', kk: 'елді мекен маңындағы аймақ', en: 'area around a settlement' },
  osm_tower: { ru: 'расчётная зона вышки из OSM', kk: 'OSM-дегі мұнараның есептік аймағы', en: 'modelled footprint of an OSM mast' },
  reported_place_vicinity: { ru: 'окрестность места из опубликованного сообщения', kk: 'жарияланған хабарда аталған орынның маңы', en: 'vicinity of a place named in a published report' },
};
const REPORT_RADIUS_KM = 1.5;
const publishers = (publisher: string) => publisher.startsWith('Akimat') ?
  { ru: 'акимат Мангистауской области', kk: 'Маңғыстау облысының әкімдігі', en: 'the Mangystau regional akimat' } :
  /^lada/iu.test(publisher) ? { ru: 'Lada.kz', kk: 'Lada.kz', en: 'Lada.kz' } :
    { ru: publisher.split(/[ ,(]/u)[0]!, kk: publisher.split(/[ ,(]/u)[0]!, en: publisher.split(/[ ,(]/u)[0]! };

function coverageText(place: Place): { field: Field; sources: Source[] } {
  const at = place.coordinates!;
  const hits = [...new Set(footprints.filter(f => covers(f, at)).map(f => f.model))].sort();
  const nearest = hits.length ? 0 : Math.min(...footprints.map(f => gapTo(f, at)));
  const near = reports.filter(r => {
    const centre = coverageCentres.get(r.id);
    return centre && straightKm(at, centre) <= REPORT_RADIUS_KM;
  }).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 2);
  const sources: Source[] = near.map(r => ({
    id: `report-${r.id}`, kind: /gov\.kz/u.test(r.url) ? 'official' : 'media', url: r.url,
    title: `Published statement of ${r.date} about mobile service: ${r.place}`, publisher: r.publisher,
    license: 'facts cited with link', accessed_at: ACC,
  }));
  const date = (iso: string) => iso.split('-').reverse().join('.');
  const technology = (value: string, lang: Lang) => /not stated/u.test(value) ?
    { ru: 'мобильная связь (поколение не указано)', kk: 'ұялы байланыс (буыны көрсетілмеген)', en: 'mobile service (generation not stated)' }[lang] :
    value.replace(' base station', { ru: ' (базовая станция)', kk: ' (базалық станция)', en: ' base station' }[lang]);
  const operator = (value: string, lang: Lang) => value === 'not stated' ?
    { ru: 'оператор не назван', kk: 'оператор аталмаған', en: 'operator not stated' }[lang] : value;
  const reported = (lang: Lang) => near.map(r =>
    `${publishers(r.publisher)[lang]}, ${date(r.date)}: ${operator(r.operator, lang)}, ${technology(r.technology, lang)}`).join('; ');
  const modelled = (lang: Lang) => hits.map(h => modelName[h]![lang]).join(', ');
  const gap = oneDecimal(nearest);
  const text: Text = {
    ru: [
      hits.length ? `По расчётной модели покрытия (низкая достоверность, это не измерения) точка попадает в зону связи: ${modelled('ru')}.` :
        `По расчётной модели покрытия (низкая достоверность, это не измерения) точка вне зон связи; ближайшая расчётная зона — в ${gap} км по прямой. Это не доказывает, что связи нет.`,
      near.length ? `Опубликованные сообщения о связи рядом (не проверены на месте): ${reported('ru')}.` : '',
      'Наличие связи на месте не подтверждено — не рассчитывайте на неё без проверки.',
    ].filter(Boolean).join(' '),
    kk: [
      hits.length ? `Қамтудың есептік моделі бойынша (сенімділігі төмен, бұл өлшеу емес) нүкте байланыс аймағына кіреді: ${modelled('kk')}.` :
        `Қамтудың есептік моделі бойынша (сенімділігі төмен, бұл өлшеу емес) нүкте байланыс аймағынан тыс; ең жақын есептік аймақ түзу сызықпен ${gap} км жерде. Бұл байланыс жоқ дегенді дәлелдемейді.`,
      near.length ? `Маңайдағы байланыс туралы жарияланған хабарлар (жерінде тексерілмеген): ${reported('kk')}.` : '',
      'Сол жерде байланыс барына кепілдік жоқ — тексермей оған сенбеңіз.',
    ].filter(Boolean).join(' '),
    en: [
      hits.length ? `In the coverage model (low confidence, not measurements) the point falls inside a service area: ${modelled('en')}.` :
        `In the coverage model (low confidence, not measurements) the point is outside the service areas; the nearest modelled area is ${gap} km away in a straight line. This does not prove there is no signal.`,
      near.length ? `Published statements about service nearby (not checked on site): ${reported('en')}.` : '',
      'Service at the place is not confirmed; do not rely on it without checking.',
    ].filter(Boolean).join(' '),
  };
  return {
    field: {
      text, method: `derive.ts: point-in-polygon on data/geo/coverage.geojson; reports of data/geo/sources/reported_coverage.json within ${REPORT_RADIUS_KM} km.`,
      source_ids: ['coverage-model', ...sources.map(s => s.id)], confidence: 'low',
    },
    sources,
  };
}

const KINDS = [
  { field: 'nearby_lodging', type: 'accommodation', ru: 'места ночлега', kk: 'түнейтін орындар', en: 'places to stay',
    caveat: { ru: 'Работают ли они и есть ли места, не подтверждено.', kk: 'Олардың жұмыс істейтіні және бос орны расталмаған.', en: 'Whether they are open or have rooms is not confirmed.' } },
  { field: 'nearby_fuel', type: 'fuel_station', ru: 'заправки', kk: 'жанармай бекеттері', en: 'fuel stations',
    caveat: { ru: 'Работает ли заправка и есть ли топливо, не подтверждено.', kk: 'Бекеттің жұмыс істейтіні және жанармай бары расталмаған.', en: 'Whether a station is open and has fuel is not confirmed.' } },
  { field: 'nearby_water', type: 'water_source', ru: 'источники воды', kk: 'су көздері', en: 'water points',
    caveat: { ru: 'Наличие воды и её пригодность для питья не подтверждены.', kk: 'Судың бары және ішуге жарамдылығы расталмаған.', en: 'Neither the presence of water nor that it is drinkable is confirmed.' } },
  { field: 'nearby_medical', type: 'medical_facility', ru: 'медучреждения', kk: 'медициналық мекемелер', en: 'medical facilities',
    caveat: { ru: 'Режим работы и экстренный приём не подтверждены; в экстренной ситуации звоните 112.', kk: 'Жұмыс тәртібі мен шұғыл қабылдауы расталмаған; төтенше жағдайда 112-ге қоңырау шалыңыз.', en: 'Opening hours and emergency admission are not confirmed; in an emergency call 112.' } },
] as const;

const base = (place: Place) => place.names.ru.replace(/ №\d+$/u, '');

function nearbyTexts(place: Place): Record<string, Field> {
  const own = place.graph.node_id;
  const snap = own ? { node: own, gapKm: 0 } : nearestNode(place.coordinates!);
  const tree = paths(snap.node, length);
  const result: Record<string, Field> = {};
  const gap = oneDecimal(snap.gapKm);
  for (const kind of KINDS) {
    const found = places.filter(p => p.type === kind.type && p.id !== place.id && p.graph.node_id && tree.cost.has(p.graph.node_id))
      .map(p => ({ p, nkm: tree.cost.get(p.graph.node_id!)! }))
      .sort((a, b) => a.nkm - b.nkm || (a.p.id < b.p.id ? -1 : 1))
      // "Aksarai" and "Aksarai №2" are one choice for a traveller.
      .filter((item, i, all) => all.findIndex(other => base(other.p) === base(item.p)) === i).slice(0, 2);
    if (!found.length) continue;
    const distance = (nkm: number, lang: Lang) => num.kmRounded1(nkm) > 0 ? `${km(nkm)} ${lang === 'en' ? 'km' : 'км'}` :
      { ru: 'менее 0.1 км', kk: '0.1 км-ден аз', en: 'under 0.1 km' }[lang];
    const list = (lang: Lang) => found.map(({ p, nkm }) => `«${p.names[lang]}» — ${distance(nkm, lang)}`).join('; ');
    const offRoad = !own;
    result[kind.field] = {
      text: {
        ru: `Ближайшие ${kind.ru} из базы по дорогам (расчёт по графу OSM${offRoad ? `, от ближайшего узла дорожной сети в ${gap} км по прямой от точки` : ''}): ${list('ru')}. ${kind.caveat.ru}`,
        kk: `Базадағы жолмен ең жақын ${kind.kk} (OSM графы бойынша есеп${offRoad ? `, нүктеден түзу сызықпен ${gap} км жердегі ең жақын жол түйінінен` : ''}): ${list('kk')}. ${kind.caveat.kk}`,
        en: `Nearest ${kind.en} in the knowledge base by road (OSM graph calculation${offRoad ? `, measured from the closest road node, ${gap} km from the point in a straight line` : ''}): ${list('en')}. ${kind.caveat.en}`,
      },
      method: `derive.ts: shortest directed road distance on data/geo/roads.geojson from the place node to KB records of type ${kind.type}.`,
      source_ids: ['osm-graph'], confidence: 'low',
    };
  }
  return result;
}

// ---------------------------------------------------------------- selection
const LANDMARKS = new Set(['sacred_site', 'natural_landmark', 'viewpoint', 'attraction', 'museum', 'heritage_site', 'settlement']);
// Points that stand for a whole area: a route or a distance to them would mislead.
const AREA_LABELS = new Set(['ustyurt-plateau', 'dead-kultuk', 'kaydak-inlet']);
const selected = places.filter(p => p.coordinates && LANDMARKS.has(p.type) && !AREA_LABELS.has(p.id) &&
  (p.type !== 'settlement' || p.flags.key_place));

const result: Record<string, { fields: Record<string, Field>; sources: Source[] }> = {};
for (const place of selected) {
  const fields: Record<string, Field> = {};
  const sources = new Map<string, Source>();
  const elevated = elevationText(place);
  if (elevated) { fields['elevation'] = elevated; sources.set(DEM.id, DEM); }
  if (place.id !== 'np-aktau') {
    const road = roadText(place);
    if (road) { fields['road'] = road; sources.set(OSM_GRAPH.id, OSM_GRAPH); }
  }
  const signal = coverageText(place);
  fields['coverage'] = signal.field;
  for (const source of [COVERAGE_MODEL, ...signal.sources]) sources.set(source.id, source);
  // A town's own services are not "nearby places" worth a road distance.
  if (place.type !== 'settlement') {
    const nearby = nearbyTexts(place);
    Object.assign(fields, nearby);
    if (Object.keys(nearby).length) sources.set(OSM_GRAPH.id, OSM_GRAPH);
  }
  result[place.id] = { fields, sources: [...sources.values()] };
}

const out = {
  generated_by: 'tools/data/kb/derive.ts',
  as_of: ACC,
  inputs: {
    'data/geo/roads.geojson (uncompressed)': sha(roadsRaw),
    'data/geo/coverage.geojson': sha(read('data/geo/coverage.geojson')),
    'data/geo/sources/reported_coverage.json': sha(read('data/geo/sources/reported_coverage.json')),
    'data/kb/raw/elevation.json': sha(read('data/kb/raw/elevation.json')),
  },
  places: result,
};
writeFileSync(join(root, 'data/kb/raw/derived.json'), `${JSON.stringify(out, null, 1)}\n`);
console.log(`${selected.length} places, ${Object.values(result).reduce((n, p) => n + Object.keys(p.fields).length, 0)} derived fields`);
