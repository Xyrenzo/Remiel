// Offline smoke of the traveller journey on real Mangystau data in an installed Chrome/Edge at 360 px.
// Run after `vite build` (npm run test:e2e). Any request to another host fails the run, except the
// Open-Meteo forecast, which is answered here with synthetic data (the network itself stays blocked).
import assert from "node:assert/strict";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const dist = fileURLToPath(new URL("../../dist/", import.meta.url));
const en = JSON.parse(readFileSync(new URL("../i18n/en.json", import.meta.url), "utf8"));
const shots = process.env.REMIEL_E2E_SHOTS;
const types = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".geojson": "application/geo+json", ".pmtiles": "application/octet-stream",
};
const browsers = [
  process.env.REMIEL_BROWSER,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);
const AKTAU = { latitude: 43.6353, longitude: 51.1682 };

let server, browser, context, page, origin;
const external = [];
const forecastRequests = [];
/** Open-Meteo's shape with constant calm weather for every requested point. */
function syntheticForecast(url) {
  const query = new URL(url).searchParams;
  const latitudes = query.get("latitude").split(",").map(Number);
  const longitudes = query.get("longitude").split(",").map(Number);
  const first = Math.floor(Date.now() / 86_400_000 - 4) * 86_400;
  const time = Array.from({ length: 240 }, (_, hour) => first + hour * 3_600);
  const rows = latitudes.map((latitude, index) => ({
    latitude, longitude: longitudes[index], ...(index ? { location_id: index } : {}),
    hourly_units: { time: "unixtime", temperature_2m: "°C", wind_gusts_10m: "m/s", precipitation: "mm" },
    hourly: { time, temperature_2m: time.map(() => 4), wind_gusts_10m: time.map(() => 7), precipitation: time.map(() => 0) },
  }));
  return JSON.stringify(rows.length === 1 ? rows[0] : rows);
}
/** A departure inside the synthetic forecast: tomorrow 08:00 in UTC+5. */
const tomorrow = `${new Date(Date.now() + 5 * 3_600_000 + 86_400_000).toISOString().slice(0, 10)}T08:00`;
const errors = [];

before(async () => {
  assert.ok(existsSync(join(dist, "index.html")), "run `npm run build` first");
  // Static server with HTTP Range support, as PMTiles reads archives in byte ranges.
  server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const file = normalize(join(dist, path === "/" ? "index.html" : path));
    if (!file.startsWith(normalize(dist + sep)) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end();
      return;
    }
    const size = statSync(file).size;
    const type = types[extname(file)] ?? "application/octet-stream";
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
    if (range) {
      const start = Number(range[1]);
      const end = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
      response.writeHead(206, { "content-type": type, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1, "accept-ranges": "bytes" });
      createReadStream(file, { start, end }).pipe(response);
      return;
    }
    response.writeHead(200, { "content-type": type, "content-length": size, "accept-ranges": "bytes" });
    createReadStream(file).pipe(response);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  const executablePath = browsers.find(candidate => existsSync(candidate));
  assert.ok(executablePath, "no installed Chrome or Edge found; set REMIEL_BROWSER");
  browser = await chromium.launch({
    executablePath, headless: true, args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"],
  });
  context = await browser.newContext({
    viewport: { width: 360, height: 780 }, geolocation: AKTAU, permissions: ["geolocation"], locale: "en-US",
  });
  await context.route("**/*", route => {
    const url = route.request().url();
    if (url.startsWith(origin) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    if (url.startsWith("https://api.open-meteo.com/v1/forecast?")) {
      forecastRequests.push(url);
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: syntheticForecast(url) });
    }
    external.push(url);
    return route.abort();
  });
  await context.addInitScript(() => {
    if (!window.localStorage.getItem("remiel.language")) window.localStorage.setItem("remiel.language", "en");
  });
  page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error" && !/404|Failed to load resource/.test(message.text())) errors.push(message.text());
  });
});

after(async () => {
  await browser?.close();
  server?.close();
});

const shown = name => page.locator(`[data-page="${name}"]:not([hidden])`);
const button = (scope, name) => scope.getByRole("button", { name, exact: true });

async function open(name) {
  await page.evaluate(target => { window.location.hash = `/${target}`; }, name);
}

async function checkLayout(name) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `${name}: horizontal overflow of ${overflow}px at 360 px`);
  if (shots) {
    mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: join(shots, `${name}.png`), fullPage: name !== "map" });
  }
}

async function stepper(scope, label, value) {
  await scope.locator(".stepper", { hasText: label }).first().locator("input").fill(String(value));
}

async function fillPlan(planner, { water = 20 } = {}) {
  await planner.getByLabel(en.depart).fill("2026-12-01T08:00");
  await button(planner, en.drive4wd).click();
  await stepper(planner, en.fullRange, 500);
  await stepper(planner, en.fuelPercent, 100);
  await stepper(planner, en.vehicles, 1);
  await stepper(planner, en.people, 2);
  await stepper(planner, en.water, water);
  await stepper(planner, en.temperature, 10);
  await stepper(planner, en.gust, 6);
  await stepper(planner, en.rain, 0);
}

test("plan from GPS to a KB place: no practice scenario, real road data", async () => {
  const started = Date.now();
  await page.goto(origin);
  const planner = shown("plan");
  assert.equal(await page.getByText(/T-001/).count(), 0, "the practice scenario is not in the app");
  await planner.locator('[data-endpoint="from"]', { hasText: en.myLocation }).waitFor({ timeout: 120_000 });
  console.log(`# cold start to GPS start on the regional graph: ${Date.now() - started} ms (desktop browser)`);
  await planner.locator('[data-endpoint="to"]').click();
  await page.getByRole("searchbox").fill("Beket");
  await page.locator('[data-place="beket-ata"]').click();
  await planner.locator('[data-endpoint="to"]', { hasText: "Beket-Ata" }).waitFor();
  await planner.getByLabel(en.depart).fill(tomorrow);
  const weather = planner.locator("[data-weather]");
  await planner.locator('[data-weather="cached_forecast"]').waitFor({ timeout: 60_000 });
  assert.equal(await weather.locator(".stepper", { hasText: en.temperature }).locator("input").inputValue(), "4");
  assert.ok(forecastRequests.length >= 1, "the forecast was requested along the route");
  assert.ok(forecastRequests.every(url => new URL(url).searchParams.get("latitude").includes(",")), "several route points");
  await fillPlan(planner);
  await weather.locator("[data-weather-reset]").waitFor();
  await checkLayout("plan");
});

test("risk: level explained; no signal is a preparation item; satisfied items shown", async () => {
  const started = Date.now();
  await shown("plan").locator("[data-assess]").click();
  const risk = shown("risk");
  await risk.locator("[data-level]").waitFor({ timeout: 60_000 });
  console.log(`# regional assess: ${Date.now() - started} ms (desktop browser)`);
  assert.equal(await risk.locator("[data-level]").getAttribute("data-level"), "yellow");
  assert.equal(await risk.locator("[data-why]").getAttribute("data-why"), "preparationOnly");
  await risk.locator('[data-hazard="no_coverage_long"][data-kind="preparation"]').waitFor();
  assert.equal(await risk.locator('[data-kind="hazard"]').count(), 0, "no driving hazard on this plan");
  await risk.locator('[data-satisfied="water"]').waitFor();
  await risk.locator('[data-satisfied="four_wd"]').waitFor();
  await risk.locator("[data-unknown]").first().waitFor();
  await checkLayout("risk");
});

test("map renders offline with the route, markers, scale bar and legend", async () => {
  await open("map");
  await page.locator('.map-canvas[data-map-state="ready"]').waitFor({ timeout: 60_000 });
  await page.locator(".maplibregl-ctrl-scale").waitFor();
  await page.waitForTimeout(1_500);
  await checkLayout("map");
  await button(page, en.mapLegend).click();
  await page.getByRole("dialog", { name: en.mapLegend }).getByText(en.poi_fuel, { exact: true }).waitFor();
  await checkLayout("map-legend");
  await button(page.getByRole("dialog"), en.close).click();
});

test("missing water gives insufficient data with the field listed", async () => {
  await open("plan");
  const planner = shown("plan");
  await stepper(planner, en.water, "");
  await planner.locator("[data-assess]").click();
  const risk = shown("risk");
  await risk.locator('[data-level="insufficient_data"]').waitFor({ timeout: 60_000 });
  await risk.locator('[data-missing-field="water_l"]').waitFor();
  await open("plan");
  await stepper(planner, en.water, 20);
});

test("the offline AI chat is reachable from the assistant and says models need the app", async () => {
  await open("assistant");
  await button(page.locator(".assistant-modes"), en.assistantModeChat).click();
  const chat = shown("chat");
  await chat.locator(".llm").waitFor();
  await checkLayout("chat");
  await button(page.locator(".assistant-modes"), en.assistantModeCited).click();
  await shown("assistant").getByLabel(en.question).waitFor();
});

test("online answers are off by default; signal recording is explained and app-only here", async () => {
  await open("settings");
  const online = shown("settings").locator("[data-online-settings]");
  assert.equal(await online.locator("[data-online-switch]").isChecked(), false);
  await online.locator("[data-online-switch]").check();
  await online.getByLabel(en.onlineKey).fill("short");
  await button(online, en.onlineKeySave).click();
  await online.getByText(en.onlineKeyInvalid).waitFor();
  await checkLayout("settings-online");
  await online.locator("[data-online-switch]").uncheck();
  await open("trip");
  await shown("trip").locator("[data-signal-card]").getByText(en.signalAppOnly).waitFor();
});

test("assistant cites the knowledge base and refuses what it cannot source", async () => {
  await open("assistant");
  const assistant = shown("assistant");
  await assistant.getByLabel(en.question).fill("What is Bozzhyra?");
  await assistant.getByRole("button", { name: en.ask }).click();
  const citation = assistant.locator(".citation-button", { hasText: /bozzhyra/i }).first();
  await citation.waitFor({ timeout: 60_000 });
  await citation.click();
  await page.locator("dialog[open]").waitFor();
  await checkLayout("assistant-citation");
  await button(page.locator("dialog[open]"), en.close).click();
  await button(assistant, en.askRules).click();
  await assistant.getByRole("button", { name: en.ask }).click();
  await assistant.locator("[data-abstained]").waitFor({ timeout: 60_000 });
});

test("offline SOS prepares at most 160 ASCII characters and never sends", async () => {
  await page.locator(".sos-pill").click();
  const sos = shown("sos");
  await sos.getByLabel(en.latitude).fill("43.65");
  await sos.getByLabel(en.longitude).fill("51.2");
  await sos.getByLabel(en.incident).fill("Машина сломалась ".repeat(20));
  await button(sos, en.prepare).click();
  const body = await sos.locator(".sos-body").innerText();
  assert.ok(body.length <= 160, String(body.length));
  assert.match(body, /^[\x20-\x7e]+$/);
  await checkLayout("sos");
});

test("check-in needs a server; the developer simulator waits for the ACK and shows the zone", async () => {
  await open("trip");
  const trip = shown("trip");
  await trip.getByText(en.pspServerNeeded).waitFor();
  await checkLayout("trip-no-server");
  await open("settings");
  const settings = shown("settings");
  for (let tap = 0; tap < 7; tap += 1) await settings.locator("[data-version]").click();
  await settings.locator("[data-developer]").click();
  await shown("developer").locator("[data-simulator-toggle]").check();
  await open("trip");
  assert.equal(await trip.getByLabel(en.grace).inputValue(), "60");
  await trip.getByLabel(en.returnTime).fill("2026-12-01T17:00");
  await trip.getByLabel(en.testContact).fill("family");
  await trip.getByLabel(en.pin).fill("4821");
  await trip.getByRole("checkbox").check();
  await button(trip, en.register).click();
  await trip.getByText(en.noAck).first().waitFor();
  await button(trip, en.simulatorAck).click();
  await trip.getByText(en.serverAck, { exact: true }).waitFor();
  await checkLayout("trip-armed");
  await button(trip, en.simulatorAlert).click();
  await trip.getByLabel(en.pin).fill("0000");
  await button(trip, en.confirmSafe).click();
  await trip.getByText(en.incorrectPin).waitFor();
  await open("map");
  await page.locator('.map-canvas[data-map-state="ready"]').waitFor({ timeout: 60_000 });
  await page.getByText(en.demoZone, { exact: false }).waitFor({ timeout: 30_000 });
  await page.waitForTimeout(800);
  await checkLayout("map-alert");
  await open("trip");
  await trip.getByLabel(en.pin).fill("4821");
  await button(trip, en.confirmSafe).click();
  await trip.getByRole("heading", { name: en.psp_safe }).waitFor();
});

test("vehicle: manual advice never changes the assessment; replay only in developer mode", async () => {
  await open("plan");
  await shown("plan").locator("[data-assess]").click();
  const risk = shown("risk");
  await risk.locator("[data-summary]").waitFor({ state: "attached", timeout: 60_000 });
  const assessed = async () => [
    await risk.locator("[data-level]").getAttribute("data-level"),
    await risk.locator("[data-summary]").textContent(),
  ];
  const before = await assessed();
  await open("vehicle");
  const vehicle = shown("vehicle");
  await button(vehicle, en.vehicleAdapter).click();
  await vehicle.getByText(en.vehicleAdapterOnlyApp).waitFor();
  await button(vehicle, en.replay).click();
  await vehicle.locator('[data-synthetic="true"]').waitFor();
  await button(vehicle, en.nextSample).click();
  await vehicle.getByText(en.sample.replace("{position}", "2").replace("{total}", "12")).waitFor();
  await button(vehicle, en.manual).click();
  await vehicle.getByLabel(en.fuelPercent).fill("8");
  await vehicle.locator('[data-warning="low_fuel"]').waitFor();
  await checkLayout("vehicle-manual");
  await open("plan");
  await shown("plan").locator('[data-vehicle-advice] [data-warning="low_fuel"]').waitFor();
  await shown("plan").locator("[data-assess]").click();
  await risk.locator("[data-level]").waitFor();
  await page.waitForTimeout(300);
  assert.deepEqual(await assessed(), before, "vehicle telemetry is advice only");
});

test("developer network replay", async () => {
  await open("developer");
  const developer = shown("developer");
  await button(developer, en.replay).click();
  for (let step = 0; step < 4; step += 1) await button(developer, en.nextSample).click();
  await developer.locator('[data-sync="DEGRADED"]').waitFor();
});

test("kk and ru keep the layout at 360 px; no external requests or page errors", async () => {
  for (const language of ["kk", "ru"]) {
    await open("settings");
    await shown("settings").getByRole("button", { name: language === "kk" ? "Қазақша" : "Русский", exact: true }).click();
    for (const name of ["plan", "risk", "map", "trip", "sos", "assistant", "chat", "vehicle", "settings"]) {
      await open(name);
      await page.waitForTimeout(name === "map" ? 1_200 : 150);
      await checkLayout(`${language}-${name}`);
    }
  }
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
});
