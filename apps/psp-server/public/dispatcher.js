const login = document.querySelector('#login');
const tokenInput = document.querySelector('#token');
const status = document.querySelector('#status');
const dashboard = document.querySelector('#dashboard');
const alertList = document.querySelector('#alerts');
const deliveryRows = document.querySelector('#deliveries');
const drafts = new Map();
const requests = new Map();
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
    zone.append(el('p', `Буфер вне графа: ${number.format(forecast.offgraph_radius_m)} м`));
    zone.append(el('p', `Расчёт ${time.format(forecast.generated_at_ms)} · остановки не учитываются`, 'metadata'));
    const intervals = forecast.intervals.slice(0, 100).map(interval =>
      `${interval.edge_id}: ${number.format(interval.from_m)}–${number.format(interval.to_m)} м${interval.on_planned_route ? ' · по маршруту' : ''}`);
    if (forecast.intervals_truncated) {
      zone.append(el('p', `Список сокращён: ${number.format(forecast.intervals.length)} из ${number.format(forecast.intervals_total)} интервалов (маршрут и ближайшие по времени). Длина по рёбрам указана для всей зоны.`, 'metadata'));
    }
    if (intervals.length) zone.append(details('Интервалы (первые 100)', intervals));
  } else {
    zone.append(el('p', unavailable[alert.zone_unavailable] ?? 'Нет прогноза.'));
  }
  position.append(fix, zone);
  card.append(position);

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
  alertList.replaceChildren();
  deliveryRows.replaceChildren();
  dashboard.hidden = true;
  login.hidden = false;
  status.textContent = 'Введите токен, чтобы увидеть тревоги.';
  tokenInput.focus();
});
