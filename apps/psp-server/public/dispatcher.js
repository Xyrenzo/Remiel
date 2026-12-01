const login = document.querySelector('#login');
const tokenInput = document.querySelector('#token');
const status = document.querySelector('#status');
const dashboard = document.querySelector('#dashboard');
const alertList = document.querySelector('#alerts');
const deliveryRows = document.querySelector('#deliveries');
const drafts = new Map();
const requests = new Map();
/** trip_id → { key, map } of the last fetched zone map; refetched only when the zone or the fix changes. */
const maps = new Map();
const SVG = 'http://www.w3.org/2000/svg';
// Three priorities that differ in width, dash and lightness as well as hue, so they stay apart in greyscale
// and for colour-blind readers. The same colours are used on the phone (apps/mobile/src/domain/map.ts).
const PRIORITY = {
  1: { color: '#b3121f', halo: '#ffffff', width: 6, haloWidth: 11, dash: null, label: 'Приоритет 1', hint: 'маршрут впереди последней точки — искать в первую очередь' },
  2: { color: '#e58a00', halo: '#ffffff', width: 3.4, haloWidth: 6, dash: null, label: 'Приоритет 2', hint: 'рядом с маршрутом — съезд, стоянка, посёлок по пути' },
  3: { color: '#6b7a8f', halo: null, width: 1.5, haloWidth: 0, dash: '5 4', label: 'Приоритет 3', hint: 'остальное, куда можно было успеть доехать' },
};
const VIEWS = [
  { id: '1', label: 'Приоритет 1', priorities: [1] },
  { id: '12', label: 'Приоритеты 1–2', priorities: [1, 2] },
  { id: 'all', label: 'Вся зона', priorities: [1, 2, 3] },
];
const time = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'medium' });
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const states = {
  RAISED: 'Ожидает доставки', NOTIFIED: 'Уведомления доставлены',
  OPERATOR_ACK: 'Принята оператором', CLOSED_SAFE: 'Безопасность подтверждена PIN',
  CLOSED_OPERATOR: 'Закрыта оператором',
};
const deliveries = {
  alert_raised: 'Тревога объявлена', connection_restored: 'Связь восстановлена',
  help_confirmed: 'Помощь запрошена', closed_safe: 'Безопасность подтверждена',
  closed_operator: 'Закрыта оператором',
};
const unavailable = {
  no_confirmed_fix: 'Местоположение ещё не получено.',
  graph_unavailable: 'Граф маршрутов недоступен.',
  fix_outside_graph: 'Поблизости от точки нет подходящего участка графа.',
  reachability_failed: 'Расчёт зоны завершился ошибкой.',
  retention_expired: 'Срок хранения данных истёк.',
};
let token = '';
let timer;
let pending = false;
let updating = false;
let session = 0;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function details(label, values) {
  const list = el('details');
  list.append(el('summary', label));
  const items = el('ul');
  for (const value of values) items.append(el('li', value));
  list.append(items);
  return list;
}

function svg(tag, attributes = {}) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function duration(seconds) {
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} ч ${minutes % 60} мин` : `${minutes} мин`;
}

/** A 1/2/5 × 10^n step that gives about `count` steps over `span`. */
function niceStep(span, count) {
  const raw = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map(step => step * magnitude).find(step => step >= raw) ?? 10 * magnitude;
}

/**
 * Offline search map (no tiles): the zone by priority, the plan split into driven and ahead, the last confirmed
 * fix, a lat/lon grid for orientation, zoom and pan. Line widths stay constant when zooming; markers too.
 * Returns a live element: the caller keeps it across refreshes so the chosen view and layers survive.
 */
function zoneMapView(data, km) {
  const W = 800;
  const H = 500;
  const [west, south, east, north] = data.bbox;
  const kx = Math.cos(((south + north) / 2) * Math.PI / 180);
  // Base projection: the whole bbox fitted into W × H; the viewBox then zooms into it.
  const spanX = Math.max((east - west) * kx, 1e-4);
  const spanY = Math.max(north - south, 1e-4);
  const base = Math.min((W - 60) / spanX, (H - 60) / spanY);
  const ox = (W - spanX * base) / 2;
  const oy = (H - spanY * base) / 2;
  const project = ([lon, lat]) => [ox + (lon - west) * kx * base, H - oy - (lat - south) * base];
  const toPath = coordinates => coordinates.map((point, i) => {
    const [x, y] = project(point);
    return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
  }).join('');
  const linesOf = geometry => geometry.type === 'MultiLineString' ? geometry.coordinates : [geometry.coordinates];
  const zones = { 1: [], 2: [], 3: [] };
  for (const feature of data.features) if (feature.properties.role === 'zone') zones[feature.properties.priority] = linesOf(feature.geometry);
  const plan = { passed: [], ahead: [] };
  for (const feature of data.features) if (feature.properties.role === 'plan') plan[feature.properties.part ?? 'ahead'].push(feature.geometry.coordinates);
  const fix = data.features.find(feature => feature.properties.role === 'fix');
  const ends = data.features.filter(feature => feature.properties.role === 'plan_end');

  const wrap = el('div', undefined, 'zmap');
  const toolbar = el('div', undefined, 'zmap-toolbar');
  const viewGroup = el('div', undefined, 'zmap-views');
  viewGroup.setAttribute('role', 'group');
  viewGroup.setAttribute('aria-label', 'Что показать');
  const zoomGroup = el('div', undefined, 'zmap-zoom');
  toolbar.append(viewGroup, zoomGroup);

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'zone-map', role: 'img',
    'aria-label': 'Карта поиска: последняя подтверждённая точка, маршрут и зона поиска по приоритетам' });
  const scaled = []; // elements whose size must not change with zoom: [node, attribute, base value]
  const keep = (node, attribute, value) => { scaled.push([node, attribute, value]); node.setAttribute(attribute, String(value)); return node; };

  // Paper and grid.
  root.append(svg('rect', { x: -W, y: -H, width: 3 * W, height: 3 * H, fill: '#faf8f3' }));
  const grid = svg('g', { stroke: '#e6e0d3', 'stroke-width': 1 });
  const gridLabels = svg('g', { fill: '#9a927f', 'font-family': 'system-ui, sans-serif' });
  // The grid follows the visible extent, so it stays useful at any zoom (redrawn in apply()).
  const unproject = (x, y) => [west + (x - ox) / (kx * base), south + (H - oy - y) / base];
  function drawGrid(view, k) {
    grid.replaceChildren();
    gridLabels.replaceChildren();
    const [lon0, lat1] = unproject(view.x, view.y);
    const [lon1, lat0] = unproject(view.x + view.w, view.y + view.h);
    const lonStep = niceStep(lon1 - lon0 || 0.01, 6);
    const latStep = niceStep(lat1 - lat0 || 0.01, 5);
    const digits = step => Math.max(0, -Math.floor(Math.log10(step)));
    for (let lon = Math.ceil(lon0 / lonStep) * lonStep; lon <= lon1; lon += lonStep) {
      const [x] = project([lon, south]);
      grid.append(svg('line', { x1: x, y1: view.y, x2: x, y2: view.y + view.h, 'vector-effect': 'non-scaling-stroke' }));
      const label = svg('text', { x: x + 3 * k, y: view.y + 13 * k, 'font-size': 10 * k });
      label.textContent = `${lon.toFixed(digits(lonStep))}° в. д.`;
      gridLabels.append(label);
    }
    for (let lat = Math.ceil(lat0 / latStep) * latStep; lat <= lat1; lat += latStep) {
      const [, y] = project([west, lat]);
      grid.append(svg('line', { x1: view.x, y1: y, x2: view.x + view.w, y2: y, 'vector-effect': 'non-scaling-stroke' }));
      const label = svg('text', { x: view.x + 4 * k, y: y - 3 * k, 'font-size': 10 * k });
      label.textContent = `${lat.toFixed(digits(latStep))}° с. ш.`;
      gridLabels.append(label);
    }
  }
  root.append(grid, gridLabels);

  const lineGroup = (lines, attributes) => {
    const group = svg('g', { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...attributes });
    if (lines.length) group.append(svg('path', { d: lines.map(toPath).join(''), 'vector-effect': 'non-scaling-stroke' }));
    return group;
  };
  const layers = {};
  const priorityLayer = priority => {
    const style = PRIORITY[priority];
    const group = svg('g', { 'data-priority': priority });
    const title = svg('title');
    title.textContent = `${style.label}: ${style.hint}`;
    group.append(title);
    if (style.halo) group.append(lineGroup(zones[priority], { stroke: style.halo, 'stroke-width': style.haloWidth, 'stroke-opacity': 0.95 }));
    group.append(lineGroup(zones[priority], { stroke: style.color, 'stroke-width': style.width, ...(style.dash ? { 'stroke-dasharray': style.dash } : {}) }));
    layers[priority] = group;
    return group;
  };
  // Lowest priority first, so priority 1 lies on top; the plan sits between 2 and 1.
  root.append(priorityLayer(3), priorityLayer(2));
  const planGroup = svg('g');
  planGroup.append(lineGroup(plan.passed, { stroke: '#9aa5ab', 'stroke-width': 2, 'stroke-dasharray': '2 5' }));
  planGroup.append(lineGroup(plan.ahead, { stroke: '#0b6b5f', 'stroke-width': 2, 'stroke-dasharray': '8 5' }));
  root.append(planGroup, priorityLayer(1));

  // Number badges, so the colours never need a legend lookup: each on one of the longest stretches of its
  // priority, away from the other badges and the fix (priority 1 is placed first).
  const lengthOf = line => line.slice(1).reduce((sum, point, i) => {
    const [x0, y0] = project(line[i]);
    const [x1, y1] = project(point);
    return sum + Math.hypot(x1 - x0, y1 - y0);
  }, 0);
  const placed = fix ? [project(fix.geometry.coordinates)] : [];
  const badgeAt = lines => {
    const candidates = lines.map(line => ({ line, length: lengthOf(line) })).sort((a, b) => b.length - a.length).slice(0, 60);
    let best = null;
    for (const { line, length } of candidates) {
      const point = project(line[Math.floor(line.length / 2)]);
      const clearance = Math.min(...placed.map(([x, y]) => Math.hypot(point[0] - x, point[1] - y)), Infinity);
      const score = Math.min(clearance, 80) * 4 + Math.min(length, 200);
      if (!best || score > best.score) best = { point, score };
    }
    if (best) placed.push(best.point);
    return best?.point;
  };
  const badgePoints = {};
  for (const priority of [1, 2, 3]) if (zones[priority].length) badgePoints[priority] = badgeAt(zones[priority]);
  const badges = svg('g', { 'font-family': 'system-ui, sans-serif', 'font-weight': 800, 'text-anchor': 'middle' });
  for (const priority of [3, 2, 1]) {
    if (!badgePoints[priority]) continue;
    const [x, y] = badgePoints[priority];
    const badge = svg('g', { 'data-priority': priority });
    badge.append(keep(svg('circle', { cx: x, cy: y, fill: PRIORITY[priority].color, stroke: '#fff' }), 'r', 11));
    scaled.push([badge.lastChild, 'stroke-width', 2.5]);
    const text = keep(svg('text', { x, y, fill: '#fff', 'dominant-baseline': 'central' }), 'font-size', 13);
    text.textContent = String(priority);
    badge.append(text);
    badges.append(badge);
    layers[priority].badge = badge;
  }
  root.append(badges);

  // Start and finish of the plan.
  for (const end of ends) {
    const [x, y] = project(end.geometry.coordinates);
    const finish = end.properties.end === 'finish';
    const marker = svg('g');
    const square = keep(svg('rect', { fill: finish ? '#0b6b5f' : '#fff', stroke: '#0b6b5f' }), 'width', 10);
    scaled.push([square, 'height', 10], [square, 'stroke-width', 2]);
    square.dataset.cx = x;
    square.dataset.cy = y;
    const label = keep(svg('text', { x: x + 9, y: y + 4, fill: '#0b6b5f', 'font-weight': 700, stroke: '#faf8f3', 'stroke-width': 3, 'paint-order': 'stroke' }), 'font-size', 11);
    label.dataset.dx = 9;
    label.dataset.dy = 4;
    label.dataset.cx = x;
    label.dataset.cy = y;
    label.textContent = finish ? 'Финиш' : 'Старт';
    marker.append(square, label);
    root.append(marker);
  }

  // The fix: an observation, drawn on top in a colour no zone uses.
  if (fix) {
    const [x, y] = project(fix.geometry.coordinates);
    const metresPerUnit = 111_320 / base;
    root.append(svg('circle', { cx: x, cy: y, r: Math.max(2, fix.properties.accuracy_m / metresPerUnit), fill: '#1b5fb3', 'fill-opacity': 0.14, stroke: '#1b5fb3', 'stroke-opacity': 0.55, 'vector-effect': 'non-scaling-stroke' }));
    const ring = keep(svg('circle', { cx: x, cy: y, fill: 'none', stroke: '#1b5fb3', 'stroke-opacity': 0.35 }), 'r', 14);
    scaled.push([ring, 'stroke-width', 4]);
    const dot = keep(svg('circle', { cx: x, cy: y, fill: '#1b5fb3', stroke: '#fff' }), 'r', 7);
    scaled.push([dot, 'stroke-width', 3]);
    const label = keep(svg('text', { x: x + 14, y: y - 12, fill: '#0f3d75', 'font-weight': 800, stroke: '#fff', 'stroke-width': 4, 'paint-order': 'stroke' }), 'font-size', 13);
    label.dataset.dx = 14;
    label.dataset.dy = -12;
    label.dataset.cx = x;
    label.dataset.cy = y;
    label.textContent = `Последняя точка · ${new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(fix.properties.received_at_ms)}`;
    root.append(ring, dot, label);
  }

  // Scale bar and north, fixed to the frame (outside the zoomed content: recomputed on every view change).
  const overlay = svg('g', { 'font-family': 'system-ui, sans-serif' });
  root.append(overlay);

  // ---- view state
  let view = { x: 0, y: 0, w: W, h: H };
  const bounds = priorities => {
    const points = priorities.flatMap(priority => zones[priority].flat());
    if (fix) points.push(fix.geometry.coordinates);
    if (points.length < 2) return { x: 0, y: 0, w: W, h: H };
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const point of points) {
      const [x, y] = project(point);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const pad = 0.12;
    let w = Math.max((x1 - x0) * (1 + 2 * pad), 40);
    let h = Math.max((y1 - y0) * (1 + 2 * pad), 25);
    if (w / h > W / H) h = w * H / W; else w = h * W / H;
    return { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h };
  };
  function apply() {
    root.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
    const k = view.w / W;
    drawGrid(view, k);
    for (const [node, attribute, value] of scaled) node.setAttribute(attribute, String(value * k));
    // Labels and squares keep their offset from their anchor at any zoom.
    for (const node of root.querySelectorAll('[data-cx]')) {
      const cx = Number(node.dataset.cx);
      const cy = Number(node.dataset.cy);
      if (node.tagName === 'rect') {
        node.setAttribute('x', String(cx - 5 * k));
        node.setAttribute('y', String(cy - 5 * k));
      } else {
        node.setAttribute('x', String(cx + Number(node.dataset.dx) * k));
        node.setAttribute('y', String(cy + Number(node.dataset.dy) * k));
      }
    }
    // Scale bar: the largest 1/2/5 km step under 140 screen px, with alternating halves.
    const metresPerPx = 111_320 / base * k;
    const maxKm = 140 * metresPerPx / 1000;
    const magnitude = 10 ** Math.floor(Math.log10(maxKm));
    const barKm = [5, 2, 1].map(step => step * magnitude).find(value => value <= maxKm) ?? magnitude;
    const barPx = barKm * 1000 / metresPerPx;
    overlay.replaceChildren();
    const at = (px, py) => [view.x + px * k, view.y + py * k];
    const [bx, by] = at(18, H - 22);
    overlay.append(svg('rect', { x: bx - 8 * k, y: by - 26 * k, width: (barPx + 16) * k, height: 36 * k, rx: 6 * k, fill: '#ffffff', 'fill-opacity': 0.85 }));
    overlay.append(svg('rect', { x: bx, y: by, width: barPx * k, height: 6 * k, fill: '#152731' }));
    overlay.append(svg('rect', { x: bx + barPx * k / 2, y: by, width: barPx * k / 2, height: 6 * k, fill: '#ffffff', stroke: '#152731', 'stroke-width': k }));
    const scaleText = svg('text', { x: bx, y: by - 7 * k, 'font-size': 12 * k, fill: '#152731', 'font-weight': 600 });
    scaleText.textContent = `${number.format(barKm)} км`;
    overlay.append(scaleText);
    const [nx, ny] = at(W - 30, 30);
    overlay.append(svg('circle', { cx: nx, cy: ny, r: 17 * k, fill: '#ffffff', 'fill-opacity': 0.9, stroke: '#c9c2b2', 'stroke-width': k }));
    overlay.append(svg('path', { d: `M${nx} ${ny - 12 * k}L${nx + 7 * k} ${ny + 8 * k}L${nx} ${ny + 3 * k}L${nx - 7 * k} ${ny + 8 * k}Z`, fill: '#152731' }));
    const northText = svg('text', { x: nx, y: ny - 20 * k, 'font-size': 11 * k, 'font-weight': 800, fill: '#152731', 'text-anchor': 'middle' });
    northText.textContent = 'С';
    overlay.append(northText);
  }
  const zoomBy = (factor, cx = view.x + view.w / 2, cy = view.y + view.h / 2) => {
    const w = Math.min(Math.max(view.w * factor, W / 400), W * 2);
    const h = w * H / W;
    view = { x: cx - (cx - view.x) * w / view.w, y: cy - (cy - view.y) * h / view.h, w, h };
    apply();
  };

  // ---- controls
  const viewButtons = VIEWS.map(option => {
    const button = el('button', option.label, 'secondary');
    button.type = 'button';
    button.addEventListener('click', () => {
      for (const other of viewButtons) other.setAttribute('aria-pressed', String(other === button));
      for (const priority of [1, 2, 3]) setLayer(priority, option.priorities.includes(priority));
      view = bounds(option.priorities.filter(priority => zones[priority].length));
      apply();
    });
    viewGroup.append(button);
    return button;
  });
  for (const [label, text, action] of [['Приблизить', '+', () => zoomBy(1 / 1.6)], ['Отдалить', '−', () => zoomBy(1.6)]]) {
    const button = el('button', text, 'secondary icon');
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.addEventListener('click', action);
    zoomGroup.append(button);
  }

  const legend = el('ul', undefined, 'zmap-legend');
  const toggles = {};
  function setLayer(priority, visible) {
    const layer = layers[priority];
    if (!layer) return;
    layer.style.display = visible ? '' : 'none';
    if (layer.badge) layer.badge.style.display = visible ? '' : 'none';
    toggles[priority]?.setAttribute('aria-pressed', String(visible));
  }
  for (const priority of [1, 2, 3]) {
    const style = PRIORITY[priority];
    const item = el('li');
    const button = el('button', undefined, 'zmap-toggle');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'true');
    button.title = 'Показать или скрыть';
    const swatch = svg('svg', { width: 44, height: 16, viewBox: '0 0 44 16', 'aria-hidden': 'true' });
    if (style.halo) swatch.append(svg('line', { x1: 3, y1: 8, x2: 41, y2: 8, stroke: '#d9d3c6', 'stroke-width': style.haloWidth, 'stroke-linecap': 'round' }));
    swatch.append(svg('line', { x1: 3, y1: 8, x2: 41, y2: 8, stroke: style.color, 'stroke-width': style.width, 'stroke-linecap': 'round', ...(style.dash ? { 'stroke-dasharray': style.dash } : {}) }));
    const badge = el('span', String(priority), 'zmap-badge');
    badge.style.background = style.color;
    const text = el('span', undefined, 'zmap-legend-text');
    text.append(el('strong', style.label), document.createTextNode(` — ${style.hint}`));
    if (km && km[priority] != null) text.append(el('span', ` · ${number.format(km[priority])} км дорог`, 'zmap-km'));
    button.append(badge, swatch, text);
    button.addEventListener('click', () => setLayer(priority, button.getAttribute('aria-pressed') !== 'true'));
    toggles[priority] = button;
    item.append(button);
    legend.append(item);
  }
  const fixed = el('li', undefined, 'zmap-static');
  fixed.append(el('span', undefined, 'zmap-dot'), document.createTextNode('Последняя подтверждённая точка — то, что прислал телефон; круг — точность GPS'));
  const route = el('li', undefined, 'zmap-static');
  const routeSwatch = svg('svg', { width: 44, height: 16, viewBox: '0 0 44 16', 'aria-hidden': 'true' });
  routeSwatch.append(svg('line', { x1: 3, y1: 5, x2: 41, y2: 5, stroke: '#0b6b5f', 'stroke-width': 2, 'stroke-dasharray': '8 5' }));
  routeSwatch.append(svg('line', { x1: 3, y1: 12, x2: 41, y2: 12, stroke: '#9aa5ab', 'stroke-width': 2, 'stroke-dasharray': '2 5' }));
  route.append(routeSwatch, document.createTextNode('Маршрут: впереди (зелёный пунктир) и уже пройденный (серые точки)'));
  legend.append(fixed, route);

  // ---- zoom with the wheel and pan by dragging
  const toView = event => {
    const box = root.getBoundingClientRect();
    return [view.x + (event.clientX - box.left) / box.width * view.w, view.y + (event.clientY - box.top) / box.height * view.h];
  };
  root.addEventListener('wheel', event => {
    event.preventDefault();
    const [cx, cy] = toView(event);
    zoomBy(event.deltaY > 0 ? 1.25 : 0.8, cx, cy);
  }, { passive: false });
  let drag = null;
  root.addEventListener('pointerdown', event => {
    drag = { x: event.clientX, y: event.clientY, view: { ...view } };
    root.setPointerCapture(event.pointerId);
    root.classList.add('dragging');
  });
  root.addEventListener('pointermove', event => {
    if (!drag) return;
    const box = root.getBoundingClientRect();
    view = { ...drag.view, x: drag.view.x - (event.clientX - drag.x) / box.width * view.w, y: drag.view.y - (event.clientY - drag.y) / box.height * view.h };
    apply();
  });
  const stop = () => { drag = null; root.classList.remove('dragging'); };
  root.addEventListener('pointerup', stop);
  root.addEventListener('pointercancel', stop);

  const frame = el('div', undefined, 'zmap-frame');
  frame.append(root);
  const caption = el('p', undefined, 'zmap-caption');
  caption.textContent = data.elapsed_s != null
    ? `Зона — куда можно было доехать за ${duration(data.elapsed_s)} после последней точки при максимальных скоростях ТЗ и без остановок. Это прогноз, а не местоположение.`
    : 'Зоны нет: показаны точка и маршрут.';
  wrap.append(toolbar, frame, legend, caption);

  // Default view: priorities 1–2 if there are any, the whole zone otherwise.
  (zones[1].length || zones[2].length ? viewButtons[1] : viewButtons[2]).click();
  return wrap;
}

/** The map section of an alert card. The live map is kept per trip and moved into the new card on refresh. */
function mapSection(alert) {
  const section = el('section', undefined, 'map-section');
  section.append(el('h4', 'Карта поиска'));
  const zoneKey = alert.predicted_zone ? alert.predicted_zone.generated_at_ms : 'none';
  const fixKey = alert.last_confirmed_fix ? alert.last_confirmed_fix.seq : 'none';
  const key = zoneKey + ':' + fixKey;
  const cached = maps.get(alert.trip_id);
  if (cached && cached.key === key && cached.node) {
    section.append(cached.node);
    return section;
  }
  const holder = el('div', undefined, 'map-holder');
  holder.append(el('p', 'Загрузка карты…', 'metadata'));
  section.append(holder);
  // One download per zone version, shared by the refreshes that happen while it runs.
  let entry = cached && cached.key === key ? cached : null;
  if (!entry) {
    const started = session;
    entry = { key, node: null, pending: null };
    entry.pending = api('/dispatcher/trips/' + alert.trip_id + '/zone').then(data => {
      if (started !== session) throw new Error('сеанс закрыт');
      const km = {};
      for (const feature of data.features) if (feature.properties.role === 'zone') km[feature.properties.priority] = feature.properties.km;
      entry.node = data.bbox ? zoneMapView(data, km) : el('p', 'Нечего показать: нет точки, зоны и маршрута с геометрией.', 'metadata');
      return entry.node;
    });
    entry.pending.catch(() => { if (maps.get(alert.trip_id) === entry) maps.delete(alert.trip_id); });
    maps.set(alert.trip_id, entry);
  }
  entry.pending.then(node => { if (holder.isConnected) holder.replaceWith(node); })
    .catch(error => { if (holder.isConnected) holder.replaceChildren(el('p', 'Карта недоступна: ' + error.message, 'metadata')); });
  return section;
}

async function api(path, body) {
  const headers = { Authorization: `Bearer ${token}` };
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, {
    headers, method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error('Токен оператора отклонён.');
    if (response.status === 409) throw new Error('Тревога уже изменилась. Обновите журнал.');
    throw new Error(`Сервер ответил с ошибкой ${response.status}.`);
  }
  return response.json();
}

function requestId() {
  // getRandomValues is available when the demo is accessed over LAN HTTP.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

async function operate(trip, kind, reason) {
  if (pending) return;
  pending = true;
  const key = trip + ':' + kind;
  const previous = requests.get(key);
  const body = previous?.reason === reason && previous ? previous : { request_id: requestId(), reason };
  requests.set(key, body);
  const started = session;
  try {
    await api(`/dispatcher/trips/${trip}/${kind}`, body);
    if (started !== session) return;
    requests.delete(key);
    if (kind === 'close') drafts.delete(trip);
    await refresh(true);
  } catch (error) {
    if (started === session) status.textContent = error.message;
  } finally {
    pending = false;
  }
}

function renderAlert(alert) {
  const open = alert.closed_at_ms === null;
  const title = open ? (alert.confirmed ? 'Запрошена помощь' : 'Неподтверждённая тревога') : states[alert.state];
  const card = el('article', undefined, 'alert');
  card.append(el('h3', title, open ? 'open' : 'closed'), el('p', alert.alert_id, 'alert-id'));
  card.append(el('p', `Создана ${time.format(alert.raised_at_ms)} · ${states[alert.state]}`, 'metadata'));
  if (alert.late_evaluated) card.append(el('p', 'Просрочка обнаружена после запуска сервера.'));
  if (alert.last_contact_at_ms !== null) {
    card.append(el('p', `Последняя связь с сервером: ${time.format(alert.last_contact_at_ms)}`));
  }
  if (alert.trip_state === 'RECOVERY_PENDING') card.append(el('p', 'Связь восстановлена. Безопасность пока не подтверждена.'));
  if (alert.operator_close_reason) card.append(el('p', `Причина закрытия: ${alert.operator_close_reason}`));

  const position = el('div', undefined, 'position');
  const fix = el('section');
  fix.append(el('h4', 'Последняя подтверждённая точка'));
  const point = alert.last_confirmed_fix;
  if (point) {
    fix.append(el('p', `${point.lat.toFixed(6)}, ${point.lon.toFixed(6)} · точность ${number.format(point.accuracy_m)} м`));
    fix.append(el('p', `Принята сервером ${time.format(point.received_at_ms)} · пакет ${point.seq}`, 'metadata'));
    fix.append(el('p', `Часы устройства: ${time.format(new Date(point.device_time_ms))}`, 'metadata'));
  } else {
    fix.append(el('p', alert.zone_unavailable === 'retention_expired' ? 'Срок хранения истёк.' : 'Координат пока нет.'));
  }
  const zone = el('section', undefined, 'forecast');
  zone.append(el('h4', 'Предполагаемая зона — прогноз'));
  const forecast = alert.predicted_zone;
  if (forecast) {
    zone.append(el('p', forecast.synthetic ? 'Синтетический демонстрационный граф' : 'Достижимость по графу'));
    zone.append(el('p', `${forecast.intervals.length} интервалов · ${number.format(forecast.total_km)} км по рёбрам`));
    if (forecast.ranking) {
      const km = forecast.ranking.km_by_priority;
      zone.append(el('p', `По приоритетам (рёбра в обоих направлениях): 1 — ${number.format(km[1])} км, 2 — ${number.format(km[2])} км (до ${forecast.ranking.detour_limit_min} мин от маршрута), 3 — ${number.format(km[3])} км · расчёт ${forecast.ranking.compute_ms} мс`));
    }
    zone.append(el('p', `Буфер вне графа: ${number.format(forecast.offgraph_radius_m)} м`));
    zone.append(el('p', `Расчёт ${time.format(forecast.generated_at_ms)} · остановки не учитываются`, 'metadata'));
    const intervals = forecast.intervals.slice(0, 100).map(interval =>
      `${interval.priority ? `П${interval.priority} · ` : ''}${interval.edge_id}: ${number.format(interval.from_m)}–${number.format(interval.to_m)} м${interval.reach_min != null ? ` · не раньше чем через ${number.format(interval.reach_min)} мин` : ''}${interval.on_planned_route ? ' · по маршруту' : ''}`);
    if (forecast.intervals_truncated) {
      zone.append(el('p', `Список сокращён: ${number.format(forecast.intervals.length)} из ${number.format(forecast.intervals_total)} интервалов (маршрут и ближайшие по времени). Длина по рёбрам указана для всей зоны.`, 'metadata'));
    }
    if (intervals.length) zone.append(details('Интервалы (первые 100)', intervals));
  } else {
    zone.append(el('p', unavailable[alert.zone_unavailable] ?? 'Нет прогноза.'));
  }
  position.append(fix, zone);
  card.append(position);
  card.append(mapSection(alert));

  if (alert.plan) {
    const route = alert.plan.edge_ids.length ? alert.plan.edge_ids : (alert.plan.path ?? []).map(p => `${p.lat}, ${p.lon}`);
    if (route.length) card.append(details('Запланированный маршрут', route));
  }
  if (open) {
    if (alert.state !== 'OPERATOR_ACK') {
      const ack = el('button', 'Принять тревогу', 'secondary');
      ack.type = 'button';
      ack.addEventListener('click', () => operate(alert.trip_id, 'ack'));
      card.append(ack);
    }
    const form = el('form');
    const reason = el('input');
    reason.id = 'reason-' + alert.trip_id;
    reason.maxLength = 500;
    reason.required = true;
    reason.value = drafts.get(alert.trip_id) ?? '';
    reason.addEventListener('input', () => drafts.set(alert.trip_id, reason.value));
    const label = el('label', 'Причина закрытия');
    label.htmlFor = reason.id;
    const controls = el('div', undefined, 'controls');
    controls.append(reason, el('button', 'Закрыть тревогу'));
    form.append(label, controls);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const value = reason.value.trim();
      if (value) void operate(alert.trip_id, 'close', value);
    });
    card.append(form);
  }
  return card;
}

async function refresh(force = false) {
  if (updating || !token || (!force && (pending || alertList.contains(document.activeElement)))) return;
  updating = true;
  const started = session;
  try {
    const feed = await api('/dispatcher/feed');
    if (started !== session) return;
    login.hidden = true;
    dashboard.hidden = false;
    tokenInput.value = '';
    status.textContent = `Журнал обновлён ${time.format(feed.server_now_ms)} · время браузера`;
    alertList.replaceChildren(...(feed.alerts.length ? feed.alerts.map(renderAlert) : [el('p', 'Тревог пока нет.')]));
    deliveryRows.replaceChildren(...feed.deliveries.map(delivery => {
      const row = el('tr');
      row.append(el('td', time.format(delivery.delivered_at_ms)), el('td', delivery.alert_id),
        el('td', delivery.recipient), el('td', deliveries[delivery.kind]));
      return row;
    }));
  } catch (error) {
    if (started === session) status.textContent = error.message;
  } finally {
    updating = false;
  }
}

login.addEventListener('submit', event => {
  event.preventDefault();
  token = tokenInput.value.trim();
  session++;
  clearInterval(timer);
  void refresh(true);
  timer = setInterval(refresh, 3_000);
});

document.querySelector('#logout').addEventListener('click', () => {
  session++;
  token = '';
  clearInterval(timer);
  drafts.clear();
  requests.clear();
  maps.clear();
  alertList.replaceChildren();
  deliveryRows.replaceChildren();
  dashboard.hidden = true;
  login.hidden = false;
  status.textContent = 'Введите токен, чтобы увидеть тревоги.';
  tokenInput.focus();
});
