# R5 — Vehicle Intelligence (ELM327) + Predictive SOS Protocol (PSP)

Фаза 0, только исследование. Дата: 2026-11-28. Автор: исследовательский агент R5.
Метки: **[V]** — проверено по источнику (ссылка рядом); **[A]** — допущение или знание без проверки в этой сессии, проверить перед тем, как опираться.

Контекст ограничений: обе функции — **дополнения** к ТЗ. По ТЗ §4.10 SOS только готовится к ручной отправке, «автоматическая доставка в 112 в объём задания не входит» [V official_case.txt:137]. По §4.3 конкурсный запас хода = `full_range_km × fuel_fraction` [V official_case.txt:72]. Обязательное ядро (маршрут, 12 факторов, KB, ассистент, SOS, Docker CLI) имеет абсолютный приоритет.

---

## TL;DR

- **PSP** — лучшая «вау»-инновация для демо, и её можно сделать без телефона: Node/Python сервер + SQLite + чистая FSM + реплей поездки с ускоренными часами + страница-симулятор диспетчера. ≈6–7 ч.
- **ELM327 вживую** — главный пожиратель времени (клоны, транспорт неизвестен). Минимум: декодер + allow-list + `ReplayTelemetryProvider`. Реальные данные снять **сторонним терминальным приложением** или с ноутбука через COM-порт, затем превратить в replay-файл. ≈2–3 ч.
- **Режем**: Network Intelligence на устройстве, фоновые сервисы Android, Kalman/particle filter, детекцию аномалий, адаптивное обучение расхода, реальные SMS и пуши.

---

## A. Vehicle Intelligence (ELM327 OBD-II)

### A1. Транспорт и как определить свой адаптер

| Транспорт | Признаки | Android API | Примечания |
|---|---|---|---|
| Bluetooth Classic SPP | Виден в системных настройках Bluetooth, имя обычно `OBDII`/`OBD2`/`V-LINK`, PIN `1234`/`0000`/`6789` [A] | `BluetoothDevice.createRfcommSocketToServiceRecord(UUID 00001101-0000-1000-8000-00805F9B34FB)` [A, стандартный SPP UUID] | На iOS не работает без MFi [A]. Windows после сопряжения создаёт исходящий COM-порт [A], поэтому можно читать с ноутбука |
| BLE (4.0+) | Часто **не** сопрягается через системные настройки; виден в сканере nRF Connect | `BluetoothGatt`: notify на RX-характеристику, write на TX | Сервисы у разных клонов разные: `FFF0` (`FFF1` notify / `FFF2` write — так у OBDLink CX [V](https://support.obdlink.com/support/solutions/articles/43000746707-obdlink-cx-adapter-notes)), `FFE0`/`FFE1` (HM-10-подобные, одна характеристика на notify и write), `18F0` [V: список кандидатов `FFF0, FFE0, 18F0` в проекте ESP32 — https://forum.arduino.cc/t/esp32-with-elm327/1315461; FFF0/FFF1 — https://forum.arduino.cc/t/obdii-elm327-mini-and-esp32-dev-module-by-espressif-communication-bluetooth-problem/1464766]. Vgate iCar Pro BLE — по памяти vendor-UUID `E7810A71-73AE-499D-8C15-FAA9AEF0C3F2` **[A, поиск не подтвердил]** |
| Wi-Fi | Точка доступа `WiFi_OBDII`/`V-LINK`, TCP `192.168.0.10:35000` [A] | обычный TCP socket | **Конфликт с PSP**: телефон, подключённый к Wi-Fi адаптера, часто теряет мобильный интернет [A] |

OBDLink MX+ — это Bluetooth Classic (BT 3.0), CX — BLE 5.1 [V](https://www.obdlink.com/faq/).

**Процедура идентификации (10 минут):** 1) посмотреть надпись на корпусе (BT / 4.0 / BLE / WiFi); 2) включить адаптер в машине (ключ в положении ON) и открыть настройки Bluetooth на Android: если устройство видно и сопрягается по PIN — это Classic; 3) иначе запустить nRF Connect: если устройство рекламирует GATT-сервисы, записать UUID сервиса и характеристик со свойствами (notify/write); 4) иначе проверить список Wi-Fi.

**Клоны «v1.5 / v2.1»:** строка версии ненадёжна. Elm Electronics не выпускала v1.5; ранние PIC-клоны (`v1.5`) поддерживали набор команд v1.0, а более поздние ARM-клоны (`v2.1`) глючат, и их перемаркировывают обратно в v1.5 [V](https://www.cnx-software.com/2022/08/27/beware-of-fake-elm327-obd-ii-bluetooth-adapters/), [V](https://transparentcar.blogspot.com/2021/04/counterfeit-arm-elm327-is-worse-than.html), [V](https://forum.forscan.org/viewtopic.php?p=5601). Datasheet сам предупреждает о клонах, «mimic the ELM327 at a software level» [V ELM327DSJ]. **Вывод:** не верить `ATI`, а прощупать возможности: отправить `ATS0`, `ATAT1`, `ATST`, `AT@1` и отметить те, на которые пришёл ответ `?` (неизвестная команда).

### A2. Инициализация и разбор ответов

Источник по командам и сообщениям — ELM327 datasheet (ELM327DSJ), https://www.elmelectronics.com/wp-content/uploads/2016/07/ELM327DS.pdf, стр. 86–88 (Error Messages) [V].

| Шаг | Команда | Назначение | Ожидание |
|---|---|---|---|
| 1 | `ATZ` | полный сброс | баннер (`ELM327 v2.1` или строка клона), ждать до `>`, таймаут ~2 с [A] |
| 2 | `ATE0` | эхо выключить | `OK` |
| 3 | `ATL0` | без перевода строк | `OK` |
| 4 | `ATS0` | без пробелов | `OK` или `?` на плохом клоне, тогда парсер удаляет пробелы сам |
| 5 | `ATH0` | без заголовков (для мульти-ECU можно `ATH1`) | `OK` |
| 6 | `ATAT1` | адаптивный тайминг (и так включён по умолчанию [V]) | `OK` / `?` |
| 7 | `ATSP0` | автопоиск протокола; **SP сохраняет протокол в EEPROM** [V], для 0 это безвредно | `OK` |
| 8 | `0100` | первый запрос запускает поиск протокола | `SEARCHING...` → `4100BE3EA813` или `UNABLE TO CONNECT`; таймаут приложения 10–15 с [A] |
| 9 | `ATDPN` | номер протокола (`A6` = auto + CAN 11 bit 500k) | для лога и replay |
| 10 | `ATRV` | напряжение на входе адаптера (pin 16), не ECU | `12.6V` |

Правила разбора:
- Читать до символа `>` и **только потом** слать следующую команду. Байт, отправленный во время обработки, прерывает операцию и даёт `STOPPED` [V стр. 88]. Отсюда одна команда за раз: очередь с мьютексом, без конвейера.
- Нормализация: убрать `\r`, `\n`, пробелы, эхо команды, строки `SEARCHING...` и `BUS INIT: ...`.
- Токены ошибок [V стр. 86–88]: `?`, `NO DATA` (нет ответа за время `AT ST`: PID не поддержан, режим не поддержан или фильтр), `UNABLE TO CONNECT`, `CAN ERROR`, `BUS ERROR`, `BUS BUSY`, `BUFFER FULL`, `DATA ERROR`, `<DATA ERROR`, `<RX ERROR`, `ERRxx`, `FB ERROR`, `LV RESET`, `ACT ALERT`, `LP ALERT`, `STOPPED`.
- Проверка ответа: первый байт = `0x40 + mode`, второй = эхо PID (`010D` → `41 0D xx`). Несколько строк означают несколько ECU; брать ответ ECU двигателя (`7E8` при `ATH1`) или первый валидный.
- Таймауты: `AT ST` по умолчанию 32 (hex) ≈ 200 мс, шаг 4 мс [V]. На уровне приложения [A]: обычный PID — 1,5 с, DTC — 3 с, после трёх подряд таймаутов — переподключение. Для BLE писать кусками ≤ 20 байт (MTU 23) [A].

### A3. PID, формулы, DTC, запрещённые команды

Формулы — https://en.wikipedia.org/wiki/OBD-II_PIDs [V]:

| PID | Параметр | Байт | Формула | Ед. |
|---|---|---|---|---|
| `0100`/`0120`/`0140`/`0160` | поддерживаемые PID | 4 | биты `A7..D0` = PID `base+1 .. base+0x20`; бит D0 = «следующий блок поддержан» | — |
| `0104` | нагрузка двигателя | 1 | `100·A/255` | % |
| `0105` | ОЖ | 1 | `A − 40` | °C |
| `010C` | обороты | 2 | `(256A + B)/4` | rpm |
| `010D` | скорость | 1 | `A` | km/h |
| `0110` | MAF | 2 | `(256A + B)/100` | g/s |
| `012F` | уровень топлива | 1 | `100·A/255` | % |
| `0142` | напряжение блока управления | 2 | `(256A + B)/1000` | V |
| `015E` | расход топлива двигателем | 2 | `(256A + B)/20` | L/h |
| `ATRV` | напряжение на адаптере | — | строка `12.6V` | V |

Бит поддержки PID `n` в блоке `base`: `i = n − base − 1; byte = i >> 3; bit = 7 − (i & 7)`.

**Оценка расхода по MAF** (только бензин): `L/h = MAF[g/s] × 3600 / (AFR × ρ)`, где `AFR = 14.7` (стехиометрия), `ρ ≈ 740–750 g/L` [A]. Допущения: замкнутый контур на стехиометрии. При полном газе (обогащение) оценка занижена, при отсечке топлива на сбросе газа — завышена. **Для дизеля метод неверен**: дизель работает на бедной смеси с переменным AFR [A]. Помечать `quality: "estimated"`, погрешность не заявлять без сверки с заправками. `015E` и `012F` на многих машинах не поддерживаются [A], поэтому null — нормальный исход.

**Mode 03 (чтение DTC, только чтение):** ответ `43 …`, на CAN первым идёт счётчик. Каждый код — 2 байта. Старшие 2 бита задают категорию: `00`=P, `01`=C, `10`=B, `11`=U [V wiki]. Следующие 2 бита — первая цифра (0–3), затем три hex-нибла: `01 33` → `P0133`. Тоже только чтение: `07` (pending), `0A` (permanent), `0902` (VIN) [V wiki].

**ЗАПРЕЩЕНО** (никогда не отправлять):
- Mode `04` — Clear DTCs and stored values [V wiki]. Сбрасывает и мониторы готовности [A].
- Mode `08` — Control operation of on-board component/system [V wiki].
- Mode `05`/`06` — не нужны, исключить.
- UDS / ISO 14229 [A]: `10` (session), `11` (ECU reset), `14` (clear DTC), `27` (security access), `28`, `2E` (write by ID), `2F` (IO control), `31` (routine control), `34`/`35`/`36`/`37` (download/upload), `3D` (write memory), `85`.
- AT-команды, меняющие постоянное состояние или адресацию: `AT@3` (одноразовая запись идентификатора, «may only use the @3 command one time» [V стр. 51]), `ATPP…` (EEPROM), `ATBRD`/`ATBRT` (скорость порта), `ATSH`/`ATCRA`/`ATCF`/`ATCM` (произвольные заголовки и фильтры), `ATMA` (поток мониторинга, переполняет BLE), `ATWM`, `ATSP` с ненулевым протоколом.

**Как обеспечить в коде — allow-list, а не deny-list:**
```ts
const ALLOWED = new Set(['ATZ','ATE0','ATL0','ATS0','ATH0','ATH1','ATAT1','ATSP0','ATDPN','ATRV','ATI','AT@1',
  '0100','0120','0140','0160','0104','0105','010C','010D','0110','012F','0142','015E','03','07','0A','0902']);
function assertAllowed(cmd: string): string {
  const norm = cmd.replace(/\s+/g, '').toUpperCase();
  if (!ALLOWED.has(norm)) throw new ForbiddenObdCommand(norm);   // log + metric
  return norm;
}
```
Низкоуровневый `send()` приватный. Наружу торчат только `readPid(key)` и `readDtcs()`. Юнит-тест перебирает `04`, `0400`, `14FF00`, `2E…`, `AT SH 7E0`, `at@3…`, варианты в нижнем регистре и с пробелами — всё должно быть отклонено.

### A4. Интеграция с Android

| Вариант | Статус | Оценка |
|---|---|---|
| `@capacitor-community/bluetooth-le` | поддерживается: 7.0.0 (Capacitor 7, янв. 2025), 8.2.0 (май 2026) [V](https://github.com/capacitor-community/bluetooth-le), [V](https://unpkg.com/@capacitor-community/bluetooth-le@8.2.0/README.md); поддерживает `androidNeverForLocation` [V] | лучший путь для BLE, если стек — Capacitor |
| Capacitor SPP-плагины | оригинальный `capacitor-bluetooth-serial` в архиве; форк `@e-is/capacitor-bluetooth-serial` (0.6.x под Capacitor 4); остальные без подтверждённой поддержки [V](https://github.com/e-is/capacitor-bluetooth-serial) | **не брать**. Если адаптер Classic, написать свой мини-плагин (~150 строк Kotlin: `connect(address)`, `write(str)`, `readUntilPrompt()`) [A: 2–3 ч] |
| Native Kotlin (`BluetoothSocket` / `BluetoothGatt`) | стабильные платформенные API | максимум контроля, нужен, если стек Kotlin или нужен FGS |

Разрешения [V](https://developer.android.com/develop/connectivity/bluetooth/bt-permissions): на Android 12+ (API 31+) — runtime `BLUETOOTH_SCAN` (флаг `neverForLocation` разрешён, только если по результатам скана не определяется местоположение) и `BLUETOOTH_CONNECT`. На API ≤ 30 — `BLUETOOTH`, `BLUETOOTH_ADMIN` и `ACCESS_FINE_LOCATION` для скана. Плагин BLE рекомендует `ACCESS_FINE_LOCATION` с `maxSdkVersion=30` [V]. Для Classic-устройства, уже сопряжённого в настройках, скан не нужен, хватает `BLUETOOTH_CONNECT` [A].

### A5. Абстракция провайдеров (TypeScript)

```ts
type TelemetryKey = 'speed_kmh'|'rpm'|'fuel_level_pct'|'coolant_c'|'engine_load_pct'
  |'fuel_rate_lph'|'maf_gps'|'ecu_voltage_v'|'adapter_voltage_v';
type NullReason = 'not_supported_by_vehicle'|'no_data'|'adapter_error'|'disconnected'
  |'stale'|'not_requested'|'manual_not_entered'|'input_unavailable';
type Support = 'supported'|'unsupported'|'unknown';

type Reading =
  | { key: TelemetryKey; value: number; unit: string; source: 'obd'|'manual'|'replay'|'derived';
      quality: 'measured'|'estimated'|'user_entered'; ts: number; mono_ms: number; raw?: string }
  | { key: TelemetryKey; value: null; reason: NullReason; inputs?: TelemetryKey[];
      source: 'obd'|'manual'|'replay'|'derived'; ts: number; mono_ms: number; raw?: string };

interface TelemetryProvider {
  readonly kind: 'real_obd'|'manual'|'replay';
  connect(): Promise<{ ok: true; adapter?: AdapterInfo } | { ok: false; error: string }>;
  disconnect(): Promise<void>;
  support(): Promise<Record<TelemetryKey, Support>>;     // из битовых масок 0100/0120/0140
  read(keys: TelemetryKey[]): Promise<Reading[]>;        // никогда не бросает на отсутствующий PID — null+reason
  readDtcs(): Promise<{ codes: string[] } | { codes: null; reason: NullReason }>;
  subscribe(keys: TelemetryKey[], periodMs: number, cb: (r: Reading[]) => void): () => void;
}
```
Классы `RealObdProvider` (транспорт подставляется: `SppTransport` | `BleTransport` | `TcpTransport`), `ManualInputProvider` (непереданное значение → `null` с `manual_not_entered`, не 0), `ReplayTelemetryProvider`.

**Формат replay (JSONL):** первая строка — заголовок, далее по одной записи на каждый запрос.
```jsonl
{"type":"header","format":"safetrip-telemetry-replay","version":1,"synthetic":false,"recorded_at":"2026-11-29T10:00:00+05:00","vehicle":{"fuel":"petrol","model":"?"},"adapter":{"transport":"ble","ati":"ELM327 v1.5","dpn":"A6"},"support":{"010D":"supported","012F":"unsupported"}}
{"t_ms":0,"cmd":"010D","raw":"410D3C","key":"speed_kmh","value":60,"unit":"km/h","supported":true}
{"t_ms":1000,"cmd":"012F","raw":"NO DATA","key":"fuel_level_pct","value":null,"unit":"%","supported":false,"reason":"not_supported_by_vehicle"}
```
При воспроизведении `value` пересчитывается из `raw` тем же декодером, а расхождение с записанным значением — ошибка теста (так replay заодно тестирует декодер). Сгенерированный файл обязан иметь `"synthetic": true`, и UI показывает плашку «синтетика».

**Распространение null:** производная величина (запас хода, расход по MAF) равна `null` с `reason: "input_unavailable"` и `inputs: [...]`, если хотя бы одного входа нет. Значение старше N секунд превращается в `stale`. UI показывает «нет данных», а не 0 или последнее значение.

### A6. Запас хода и конкурсное правило

- **Обоснованно:** `range_km = fuel_level_pct/100 × tank_l / cons_l_per_100km × 100`. Объём бака и расход вводит пользователь или берутся из паспорта. Результат показывать **интервалом** (расход ±15 % [A]) с резервом. Датчик уровня нелинеен и плещется на бездорожье, поэтому брать медиану за 30–60 с на ровном ходу или стоянке [A].
- **Спекулятивно:** «адаптивное обучение» расхода по MAF за одну короткую поездку; перенос асфальтового расхода на грунт и пески; любые цифры точности без журнала заправок.
- **Отношение к конкурсу:** конкурсный запас хода = `full_range_km × fuel_fraction`, на доступных заправках бак полный, `fuel_gap` срабатывает при > 80 % [V official_case.txt:72,80,103]. **Телеметрия не должна менять выход `assess`**. Модуль `vehicle/` не импортируется в `core/competition` (проверяется линтером зависимостей или тестом). У CLI нет флага телеметрии. В приложении допустим только явный жест «подставить измеренные N % как `fuel_fraction` в НОВУЮ оценку», и в карточке оценки это видно как пользовательский ввод.

---

## B. Predictive SOS Protocol

### B7. Аналоги (prior art)

| Система | Триггер | Эскалация | Ложная тревога |
|---|---|---|---|
| AdventureSmart (Канада) | план поездки оставляется доверенному лицу, **никто не мониторит** | контакт сам звонит 911/RCMP; советуют задавать «return time» и отдельно «call time» на несколько часов позже [V](https://www.piquenewsmagazine.com/whistler-news/new-app-aims-to-improve-backcountry-safety-2506226), [V](https://chilliwacksar.org/how-a-trip-plan-helps-june-26-2018/) | SAR лучше лишний раз «отбоить» |
| Cairn | маршрут + ожидаемое время возвращения | при просрочке контакты получают последние точки и инструкцию (например, «звоните 911») [V](https://apps.apple.com/us/app/cairn-the-trail-safety-app/id964300002), [V](https://gearjunkie.com/technology/6-emergency-alert-app-backcountry) | check-in отменяет; grace-период не документирован |
| Kitestring | SMS-пинг в назначенное время | ~5 мин без ответа → контактам уходит настраиваемое сообщение (данные 2014 г.) [V](https://techcrunch.com/2014/04/16/kitestring/amp/) | ответ по SMS или продление |
| Noonlight | тревога (или таймер в SafeStream: 20 с на PIN) | операторы пишут и звонят пользователю; без отмены по PIN уведомляют PSAP; если пользователь не отвечает, помощь всё равно едет [V](https://help.noonlight.com/en/articles/2114600-how-does-the-button-work), [V](https://sites.google.com/view/safestreamhq) | отмена только по PIN или через разговор с оператором |
| Garmin inReach | check-in ручной, тексты предопределены; **встроенного таймера просрочки нет** [V](https://www8.garmin.com/manuals/webhelp/GUID-9A17B80C-F7A5-4535-8E7D-E8F0ECD1DCD4/EN-US/GUID-CB34EE5E-68DE-4616-A9ED-C07D89883571.html) | «missed check-in» делают сторонние сервисы (SafetyLine) [V](https://safetyline.zendesk.com/hc/en-us/articles/40640723270036-Configuring-Garmin-inReach-Satellite-Device-Notifications-for-your-Company) | — |
| ZOLEO | SOS кнопкой | GEOS; отмена после подтверждения останавливает SAR [V](https://www.zoleo.com/how-zoleo-sos-works); отправленный check-in отменить нельзя [V](https://support.zoleo.com/hc/en-us/articles/42175101308692-Check-In-Messages-Overview) | отмена удержанием кнопки или из приложения |

Bivy, Life360, NPS и what3words не изучались (what3words — геокодирование, к таймерам просрочки отношения не имеет).

**Уроки:**
1. Разделять «ожидаемое прибытие» и «время тревоги» явным grace-периодом. У нас: консервативный ETA + 45–60 мин (контекст §2.8).
2. Перед эскалацией к контактам пытаться связаться с самим пользователем (Noonlight, Kitestring). В степи без связи это невозможно, поэтому пишем в журнал `user_unreachable` и честно отражаем это в уведомлении.
3. Отмена — только явное аутентифицированное действие (PIN). Закрытие уже разосланной тревоги рассылается **всем** получателям.
4. Продление дедлайна пользователем, пока есть связь, — главный инструмент против ложных тревог (Kitestring).
5. Ни один потребительский сервис не передаёт вызов в службы по таймеру без человека-оператора. Наш «диспетчер» — симулятор с человеком в контуре, и это совпадает с ТЗ (автодоставка в 112 вне объёма).
6. Уведомление содержит инструкцию к действию: «позвоните 112, передайте маршрут и последнюю точку».

### B8. Формальная FSM

Три ортогональные машины:
- `TripState` — авторитетная на сервере; DRAFT и REGISTRATION_PENDING существуют только на клиенте.
- `ConnectivityState` — на клиенте, информационная; сервер видит только `last_contact_age`.
- `AlertState` — на сервере, по одной на тревогу; статусы доставки ведутся по каждому получателю.

Обозначения: `T_c` — консервативное время прибытия, `T_alert = T_c + grace` (grace 45–60 мин), `now_srv` — часы сервера.

**TripState — таблица переходов**

| # | Из | Событие | Guard | Действие | В |
|---|---|---|---|---|---|
| 1 | DRAFT | `activate` | маршрут, `T_c`, ≥1 контакт, согласие получено | outbox ← `REGISTER{trip_id=uuid, plan, eta_offset_s, grace_s, pin_hash}` | REGISTRATION_PENDING |
| 2 | REGISTRATION_PENDING | `server_ack` | `ack.trip_id` совпадает, сервер вернул токен и `T_alert` | сохранить токен; UI «Контроль активен до HH:MM» | ARMED |
| 3 | REGISTRATION_PENDING | `send_failed` / таймаут | — | ретрай с backoff; UI красным: «НЕ активирован — используйте Offline SOS» | REGISTRATION_PENDING |
| 4 | REGISTRATION_PENDING | `abort` | — | удалить из outbox | DRAFT |
| 5 | ARMED | первый `ping` в пути или наступило время старта | — | — | TRACKING |
| 6 | ARMED, TRACKING | `cancel` | аутентифицирован, AlertState = NONE | уведомить контакты «поездка отменена» (опц.) | CANCELLED |
| 7 | TRACKING, OVERDUE | `extend(new_T_c)` | аутентифицирован, `new_T_c > now_srv`, суммарное продление ≤ лимита (напр. 12 ч) | пересчитать `T_alert`, записать в аудит | TRACKING |
| 8 | TRACKING, OVERDUE | `arrived` | аутентифицирован | закрыть поездку | COMPLETED |
| 9 | TRACKING | `tick` | `now_srv ≥ T_c` | пометить просрочку; попытаться уведомить пользователя | OVERDUE |
| 10 | OVERDUE | `tick` | `now_srv ≥ T_alert` | Alert := RAISED; рассчитать зону; уведомить контакты и диспетчера с меткой **«НЕПОДТВЕРЖДЁННАЯ»** | ALERT_ACTIVE |
| 11 | TRACKING, OVERDUE | `manual_sos` | аутентифицирован | Alert := RAISED (`kind=manual`) | ALERT_ACTIVE |
| 12 | ALERT_ACTIVE | `ping` (новый `seq`) | аутентифицирован | обновить последнюю подтверждённую точку; разослать «связь восстановлена, безопасность НЕ подтверждена»; запросить подтверждение у пользователя | RECOVERY_PENDING |
| 13 | RECOVERY_PENDING | `safe_confirm` | токен + PIN | Alert := CLOSED_SAFE; уведомить **всех** получателей | SAFE_CONFIRMED |
| 14 | RECOVERY_PENDING | `need_help` | аутентифицирован | `alert.confirmed=true`, повторная рассылка | ALERT_ACTIVE |
| 15 | RECOVERY_PENDING | `tick` | нет подтверждения X мин | напоминание пользователю; тревога остаётся | RECOVERY_PENDING |
| 16 | ALERT_ACTIVE | `operator_close(reason)` | роль оператора; причина обязательна (напр. «дозвонились») | Alert := CLOSED_OPERATOR; уведомить всех | SAFE_CONFIRMED |
| 17 | SAFE_CONFIRMED | все уведомления доставлены или превышен лимит попыток | — | — | COMPLETED |
| 18 | любое | `ping` с `speed > 0`, движение, телеметрия | — | **только обновление данных, без перехода** | то же |
| 19 | терминальное | запоздалый пакет | — | сохранить для аудита | то же |

**ConnectivityState (клиент):** `ONLINE → DEGRADED` (EWMA RSRP ниже порога, или отрицательный тренд, или ≥1 неудачная синхронизация, или до известной зоны `no_coverage` по маршруту осталось < N км) — увеличить частоту синхронизации и отправить checkpoint. `DEGRADED → OFFLINE` (K неудачных синхронизаций подряд или нет сети) — только локальная запись, outbox копится. `ONLINE → OFFLINE` напрямую разрешён (внезапная потеря). `* → ONLINE` после первого успешного ответа сервера — сброс outbox по порядку `seq`.

**AlertState:** `NONE → RAISED → NOTIFIED` (по каждому получателю: `pending|sent|failed`) `→ OPERATOR_ACK → CLOSED_SAFE | CLOSED_OPERATOR`. Переход в закрытые состояния возможен только из TripState #13 и #16.

**Инварианты:**
- I1. ARMED только после ACK сервера; без ACK UI никогда не пишет «активирован».
- I2. Тревога **никогда** не закрывается автоматически: ни скоростью, ни движением, ни новым пингом. Закрыть можно только через `safe_confirm` (токен + PIN) или `operator_close` с причиной.
- I3. Прогноз ≠ позиция. `last_confirmed_fix` (время на устройстве, время приёма сервером, точность) и `predicted_zone` (метод, допущения, `generated_at`) — разные типы, по-разному отображаются; в текстах пишется «предполагаемая зона».
- I4. Дедлайны вычисляются только по часам сервера.
- I5. Событие записывается в append-only журнал **до** побочных эффектов. Уведомления идемпотентны по `(alert_id, recipient, kind)`.
- I6. Отсутствие данных не означает ни «безопасно», ни «опасно»: тревогу запускает только дедлайн или ручной SOS.
- I7. Пакет с повторяющимися `(trip_id, seq)` ничего не меняет.
- I8. Обязательный Offline SOS работает независимо от состояния PSP.

**Сценарии отказов**

| Сценарий | Ожидаемое поведение | Тест |
|---|---|---|
| Внезапная потеря без checkpoint | у сервера последний ping; дедлайн идёт; тревога в `T_alert` | реплей с обрывом без checkpoint |
| Постепенная деградация | checkpoint отправлен, частота выросла | синтетический спад RSRP |
| Дубликаты | `INSERT OR IGNORE`, тот же ACK | один пакет ×3 |
| Нарушенный порядок | сохраняем всё; «последняя точка» = максимальный `seq`, не по времени устройства | перемешанная пачка |
| Перезапуск сервера | дедлайны лежат в SQLite; при старте watchdog догоняет просроченные (`late_evaluated=true`) | `kill -9` во время TRACKING |
| Перезапуск устройства | outbox, `next_seq` и токен в SQLite; `next_seq` сохраняется **до** отправки (пропуск допустим, повтор нет) | убить процесс клиента |
| Расхождение часов | клиент шлёт `eta_offset_s` относительно момента регистрации; сервер считает `T_c = recv_time + offset` | клиент с часами +2 ч |
| Дедлайн уже в прошлом | `409 deadline_in_past`, пользователь исправляет | — |
| Ложная тревога (ночёвка без связи) | «неподтверждённая»; закрытие уходит всем; профилактика — продление и ночёвки в плане | реплей «стоянка 3 ч» |
| Сервер недоступен до выезда | остаётся REGISTRATION_PENDING; явный отказ в UI | сервер выключен |

### B9. Надёжность

- **Outbox клиента (SQLite):** `outbox(seq INTEGER PRIMARY KEY, trip_id, kind, payload_json, created_dev_ts, attempts, next_attempt_at, acked_at)`. Отправка пачкой от старых к новым; сервер отвечает `acked_up_to` и статусом каждой записи. Backoff экспоненциальный с jitter: от 5 с до 5 мин [A].
- **Сервер:** `UNIQUE(trip_id, seq)` + `INSERT OR IGNORE`; регистрация идемпотентна, потому что `trip_id` генерирует клиент (UUID) и он же служит idempotency key. SQLite в режиме WAL, `synchronous=FULL` для журнала событий [A]. Watchdog каждые 10–30 с: `SELECT … WHERE state IN (...) AND deadline <= now`. Интервалы внутри процесса — по монотонным часам; абсолютные дедлайны хранятся как wall-clock UTC (на одном хосте это приемлемо, ограничение указано в документации).
- **Тестируемость:** FSM — чистая функция `transition(state, event, now) → { state, effects[] }`; часы — через интерфейс `Clock`; демо-режим `--time-scale 60` **показывается на экране**.
- **Аутентификация:** при регистрации сервер выдаёт случайный 256-битный токен на поездку и хранит его хэш; все запросы идут с `Authorization: Bearer`. `safe_confirm` дополнительно требует PIN (хэш хранится с регистрации). У диспетчерской страницы свой операторский токен. HMAC тела запроса — только если останется время; в проде — TLS.
- **Согласие и хранение:** отдельный экран согласия перечисляет, что уходит на сервер и контактам (маршрут, точки, заряд, телеметрия) и на какой срок. Предлагаемые сроки: трек удаляется через 7 дней после COMPLETED, при тревоге хранится 30 дней [A]. Минимизация: в пакет — сводка телеметрии, а не поток. Закон РК «О персональных данных и их защите» (2013) требует хранить данные на территории РК [A — нужна юридическая проверка].
- **Стек сервера:** на том же языке, что и ядро, — ради общих JSON Schema и общей FSM-функции. Ядро на TypeScript → Node 22 LTS + Fastify + better-sqlite3. Ядро на Python → FastAPI + stdlib `sqlite3`. Go ради одного дня — лишний третий язык. Сервер живёт в **отдельном** compose-сервисе и не входит в образ `--network none`.

### B10. Network Intelligence на Android

| Метрика | API | Разрешения | Примечание |
|---|---|---|---|
| RSRP / RSRQ / RSSNR | `CellSignalStrengthLte.getRsrp/getRsrq/getRssnr`, API 26 | — | RSRP −140…−43 dBm, RSSNR −20…+30 dB; при отсутствии значения `CellInfo.UNAVAILABLE` [V](https://developer.android.com/reference/android/telephony/CellSignalStrengthLte) |
| Снимок сигнала | `TelephonyManager.getSignalStrength()` (API 28 [A]), `SignalStrength.getCellSignalStrengths()` (API 29 [A]) | — | — |
| Подписка | `TelephonyCallback.SignalStrengthsListener` API 31 [V](https://developer.android.com/reference/android/telephony/TelephonyCallback.SignalStrengthsListener); до 31 — `PhoneStateListener` (deprecated) [V](https://developer.android.com/reference/android/telephony/PhoneStateListener) | — | события по факту изменения в модеме |
| Список сот | `getAllCellInfo`, `TelephonyCallback.CellInfoListener` (API 31) | `ACCESS_FINE_LOCATION` (+ `READ_PHONE_STATE` для listener) [V](https://developer.android.com/reference/android/telephony/TelephonyCallback.CellInfoListener) | значения кэшируются и обновляются с ограничением частоты [A] |
| Валидность интернета | `ConnectivityManager.NetworkCallback`, `NET_CAPABILITY_VALIDATED` [A] | `ACCESS_NETWORK_STATE` | — |
| Достижимость сервера | heartbeat приложения: RTT и доля успехов | — | **единственная истинная метрика** |

На многих устройствах RSRQ и RSSNR приходят как `UNAVAILABLE` (зависит от производителя) [A]. Пассивная подписка дешёвая, а каждый активный пинг будит радио [A].

**Эвристика:** EWMA (α≈0.3) по RSRP с выборкой раз в 5–10 с и тренд как наклон линейной регрессии за окно 60–120 с. Checkpoint отправляется, если `rsrp_ewma < −110 dBm`, или `slope < −1.5 dB/10 s` при `rsrp < −100`, или была недавняя неудачная синхронизация. **Сильнейший предиктор — карта:** до входа в сегмент `no_coverage` из геослоя данных остаётся ≤ 2 км по маршруту. Все пороги — [A], настраиваются по записям. **Честная оговорка:** связь часто пропадает мгновенно (тень рельефа, сбой хендовера, авиарежим, севшая батарея). Checkpoint — бонус, а безопасность держится на серверном дедлайне. Метрика: доля потерь, перед которыми checkpoint успел доставиться за ≤ Δ.

### B11. Фоновая работа (Android 14/15)

- FGS обязан объявить тип: `foregroundServiceType="location"` + разрешение `FOREGROUND_SERVICE_LOCATION`, иначе `MissingForegroundServiceTypeException`. Нужны включённая геолокация и `ACCESS_FINE` или `ACCESS_COARSE_LOCATION`; «vehicle activity tracking» — допустимый сценарий [V](https://developer.android.com/about/versions/14/changes/fgs-types-required), [V](https://developer.android.com/develop/background-work/services/fgs/service-types). Для BLE-OBD добавить тип `connectedDevice` [A]. Запускать FGS только из видимого приложения [A].
- WorkManager: период не меньше 15 минут, выполнение может откладываться Doze и оптимизациями системы [V](https://developer.android.com/reference/androidx/work/PeriodicWorkRequest).
- OEM-оптимизаторы батареи (Xiaomi, Samsung, Huawei) могут убить даже FGS [A].
- В Capacitor/WebView JS-таймеры в фоне замирают, поэтому фоновая синхронизация должна быть **нативной** [A]. Это важно для выбора стека.
- **Вывод:** частота синхронизации — best effort. Сервер не должен предполагать никакой частоты пингов, только дедлайн.

### B12. Predictive Location

**Алгоритм (time-bounded reachability):** последнюю подтверждённую точку `p0` (время `t0`, точность σ) привязываем к рёбрам графа в радиусе `max(σ, 50 м)`. Бюджет `B = now_srv − t0`. Dijkstra по стоимости `L_e / vmax(surface_e)` от обоих концов стартового ребра с учётом смещения точки на нём; остановки игнорируются, так что получается **верхняя граница** достижимости. Выход — множество интервалов рёбер: `{edge_id, from_m, to_m, on_planned_route}`. Дополнительно — буфер «вне графа» радиусом `v_offroad × B` вокруг `p0` с явной пометкой. На графе региона (~10⁵ рёбер) это миллисекунды, поэтому BMSSP не нужен [A]. Значения `vmax` по покрытию согласовать с моделью ETA и риск-движком (одни и те же константы).

**Формат:** `{method:"time_bounded_dijkstra", assumptions:{vmax_by_surface, v_offroad, stops:"ignored→upper bound"}, last_confirmed:{…}, elapsed_s, intervals:[…], offgraph_radius_m, total_km}`. Вместо вероятностей — «ранжированные гипотезы»: сначала участок запланированного маршрута «впереди», затем остальное.

**Оценка (воспроизводимо):** генератор синтетических сценариев на реальном графе с фиксированным seed. Профили скорости ≤ vmax, остановки по Пуассону, вероятность отклонения от маршрута, офф-роуд вставки. Обрыв в `t0`, оценка через Δt ∈ {15, 30, 60, 120} мин. Метрики: **coverage** (доля сценариев, где истинная точка ≤ 50 м от зоны), **размер** (км рёбер и км² буфера). Бейзлайны: круг `vmax_max·Δt`, точка линейной экстраполяции, отрезок запланированного маршрута. Внутри модели coverage = 100 % **по построению** — это надо прямо сказать. Содержательны размер зоны относительно круга и coverage при нарушении допущений (превышение vmax, бездорожье).

**Почему без вероятностей:** нет реальных траекторий туристов Мангистау, поэтому параметры particle filter были бы выдуманы, а «вероятности» — фикцией. Контекст прямо требует «при наличии обоснованной модели» (§2.7).

### B13. ВЕРДИКТ ПО ОБЪЁМУ

Прямо: из всех «экстра» только PSP-демо и зона поиска дают зрелищный и честный результат за разумное время. ELM327 вживую и Network Intelligence на устройстве — ловушки по времени.

**(i) Минимальное PSP-демо ≈ 6–7 ч**

| Шаг | Часы |
|---|---|
| FSM как чистая функция + табличные тесты по таблице B8 (дубли, порядок, рестарт, расхождение часов) | 1.5 |
| Сервер: `POST /trips` (ACK+токен), `POST /trips/:id/pings` (пачка, dedup), `/extend`, `/arrived`, `/safe`, watchdog, `GET /dispatcher/feed`, SQLite | 2 |
| Клиент-симулятор: реплей поездки JSONL (`t_s, lat, lon, acc_m, speed_kmh, heading, rsrp_dbm, net`) с обрывом и восстановлением связи; ускоренные часы | 1 |
| Страница диспетчера и контактов (статичный HTML, опрос): состояние, последняя точка ≠ зона, метка «НЕПОДТВЕРЖДЁННАЯ», лог «SMS контакту (симуляция)» | 1–1.5 |
| Зона: вызов Dijkstra ядра с бюджетом времени (если API маршрутизатора готов) | 1 |
| Сценарий надёжности для видео: `kill -9` сервера → рестарт → тревога всё равно срабатывает | 0.5 |

Интеграцию PSP в мобильное приложение — только при остатке времени (тот же API).

**(ii) Минимальное ELM327-демо ≈ 2–3 ч (+1 ч на живые данные)**

| Шаг | Часы |
|---|---|
| Декодер (парсер ответов, битовые маски, формулы, DTC) + allow-list + тесты на записанных строках | 1 |
| `ReplayTelemetryProvider` + `ManualInputProvider` + панель в UI с «нет данных» для неподдержанных PID | 1 |
| Живые данные **без собственного транспорта**: Classic → ноутбук, COM-порт, Node `serialport`/pyserial; BLE → терминальное Android-приложение (например, Serial Bluetooth Terminal [A]); лог → replay-файл. Записывать на стоящей машине с включённым зажиганием, не за рулём | 1 |
| Живое подключение из приложения — **только** если адаптер BLE, стек Capacitor и есть Android-телефон; таймбокс 1.5 ч, иначе откат на replay | (1.5) |

**(iii) Резать:** собственный SPP-плагин; Wi-Fi адаптер в приложении; детекцию аномалий; адаптивное обучение расхода; уточнение ETA и пересчёт рисков по телеметрии; Network Intelligence на устройстве (заменить реплеем трассы сигнала + checkpoint по карте); Android FGS и фоновую синхронизацию (описать в README); Kalman, particle filter, BMSSP; реальные SMS, пуши и Telegram; HMAC тела (хватит Bearer); вероятности зоны.

---

## Риски

1. Отладка Bluetooth и клонов съест день — жёсткий таймбокс 1 ч, затем replay.
2. PSP или телеметрия случайно станут зависимостями CLI → провал на `--network none`. Нужны отдельный compose и тест импорта.
3. Ускоренное время в демо, если не раскрыть его на экране, подрывает доверие.
4. Персональные данные и геолокация: согласие, сроки хранения, локализация в РК [A]. Нельзя подавать как «интеграцию со 112».
5. Ложные тревоги: формулировка «неподтверждённая», продление, ночёвки в плане.
6. Wi-Fi адаптер отрезает мобильный интернет — конфликт с PSP.
7. Случайная отправка mode `04` — снимается allow-list и тестом.
8. Безопасность при записи: телефон не трогать за рулём, записывать с пассажиром или на стоянке.
9. `012F`/`015E` отсутствуют на машине — показываем честный null, это нормально.
10. Стек не утверждён: от него зависят выбор BLE-плагина, язык сервера и реализуемость фона.

## Открытые вопросы к пользователю

1. Адаптер: надпись или модель, фото корпуса. Виден ли в настройках Bluetooth с PIN, только в nRF Connect или как Wi-Fi?
2. Телефон: модель и версия Android. Есть ли Android вообще (iOS не умеет SPP без MFi [A])?
3. Машина: марка, год, **бензин или дизель** (для дизеля MAF-метод неверен). Будут ли 30 минут на запись?
4. Мобильный стек (Capacitor/TS, Kotlin, RN, Flutter) и язык ядра — от этого зависит язык PSP-сервера.
5. Можно ли запускать PSP-сервер на ноутбуке (localhost/LAN) на Demo Day и в видео, или нужен публичный хост?
6. Доверенный контакт: достаточно симуляции (лог и веб-страница), или нужен реальный канал (Telegram-бот требует интернет)?
7. Grace по умолчанию 45 или 60 минут? Устраивает ли ускорение времени в демо?
8. Есть ли реально 6–8 человеко-часов после ядра, и кто ими владеет?

## Источники

ELM327 datasheet (ELM327DSJ) https://www.elmelectronics.com/wp-content/uploads/2016/07/ELM327DS.pdf · OBD-II PIDs https://en.wikipedia.org/wiki/OBD-II_PIDs · OBDLink CX https://support.obdlink.com/support/solutions/articles/43000746707-obdlink-cx-adapter-notes · OBDLink FAQ https://www.obdlink.com/faq/ · клоны: https://www.cnx-software.com/2022/08/27/beware-of-fake-elm327-obd-ii-bluetooth-adapters/ , https://forum.forscan.org/viewtopic.php?p=5601 , https://transparentcar.blogspot.com/2021/04/counterfeit-arm-elm327-is-worse-than.html · BLE UUID: https://forum.arduino.cc/t/esp32-with-elm327/1315461 · Capacitor BLE: https://github.com/capacitor-community/bluetooth-le · SPP: https://github.com/e-is/capacitor-bluetooth-serial · BT permissions: https://developer.android.com/develop/connectivity/bluetooth/bt-permissions · Telephony: https://developer.android.com/reference/android/telephony/CellSignalStrengthLte , https://developer.android.com/reference/android/telephony/TelephonyCallback.CellInfoListener · FGS: https://developer.android.com/about/versions/14/changes/fgs-types-required · WorkManager: https://developer.android.com/reference/androidx/work/PeriodicWorkRequest · Prior art: ссылки в таблице B7.
