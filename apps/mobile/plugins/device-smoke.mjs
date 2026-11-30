// Real-phone smoke of the traveller journey (debug APK, USB). Measures cold start, road-data load,
// assess time, memory and map frame rate, and saves screenshots.
// Usage: node plugins/device-smoke.mjs <screenshot dir> [en|ru|kk ...]
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { adb, connect, shot } from "./cdp.mjs";

const out = process.argv[2] ?? "device-shots";
const languages = process.argv.slice(3);
const report = {};
const log = (key, value) => { report[key] = value; console.log(`${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`); };

function memory() {
  const lines = adb("shell", "dumpsys", "meminfo").split("\n");
  const pick = pattern => lines.find(line => pattern.test(line))?.trim().split(":")[0] ?? null;
  return { app: pick(/kz\.remiel \(pid/), renderer: pick(/sandboxed_process0.*\(pid/) };
}

adb("shell", "svc", "power", "stayon", "usb");
adb("shell", "input", "keyevent", "KEYCODE_WAKEUP");
adb("shell", "am", "force-stop", "kz.remiel");
adb("logcat", "-c");
const launched = Date.now();
const start = adb("shell", "am", "start", "-W", "-n", "kz.remiel/.MainActivity");
log("activityStart", start.match(/TotalTime: (\d+)/)?.[1] + " ms");
await sleep(1_500);
const { browser, page } = await connect();
try {
  page.setDefaultTimeout(120_000);
  await page.locator('.topbar').waitFor();
  await page.waitForFunction(() => !document.querySelector(".status-chip"), null, { timeout: 180_000 });
  log("launchToRoadsReady", `${Date.now() - launched} ms`);
  log("memoryRoadsReady", memory());
  // The script reads English labels: switch the app language and reload (roads load again).
  await page.evaluate(() => { window.localStorage.setItem("remiel.language", "en"); window.location.hash = "/plan"; });
  let reloaded = Date.now();
  await page.reload();
  await page.locator('.topbar').waitFor();
  await page.waitForFunction(() => !document.querySelector(".status-chip"), null, { timeout: 180_000 });
  log("reloadToRoadsReady", `${Date.now() - reloaded} ms`);
  await shot(`${out}/01-plan-start.png`, page);

  // Start: GPS if it lands in the region, else Aktau from the list.
  await page.locator('[data-endpoint="from"]').waitFor();
  await sleep(2_500);
  const fromText = await page.locator('[data-endpoint="from"]').innerText();
  log("startEndpoint", fromText.replace(/\s+/g, " "));
  if (!/My location/.test(fromText) || /Choose/.test(fromText)) {
    await page.locator('[data-endpoint="from"]').click();
    await page.getByRole("searchbox").fill("Aktau");
    await page.locator('[data-place="np-aktau"]').click();
  }
  await page.locator('[data-endpoint="to"]').click();
  await page.getByRole("searchbox").fill("Beket");
  await shot(`${out}/02-destination-search.png`, page);
  await page.locator('[data-place="beket-ata"]').click();
  const plan = page.locator('[data-page="plan"]');
  await plan.getByRole("button", { name: "4WD / AWD", exact: true }).click();
  const step = (label, value) => plan.locator(".stepper", { hasText: label }).first().locator("input").fill(String(value));
  await step("Full-tank range", 500);
  await step("Starting fuel", 100);
  await step("People", 2);
  await step("Water", 20);
  await step("Temperature", 8);
  await step("Wind gusts", 6);
  await step("Rain in last 72 h", 0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(`${out}/03-plan-filled.png`, page);

  let started = Date.now();
  await plan.locator("[data-assess]").click();
  await page.locator('[data-page="risk"]:not([hidden]) [data-level]').waitFor();
  log("assess", `${Date.now() - started} ms`);
  log("level", await page.locator('[data-page="risk"] [data-level]').getAttribute("data-level"));
  log("why", await page.locator('[data-page="risk"] [data-why]').innerText());
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(300);
  await shot(`${out}/04-risk-top.png`, page);
  await page.evaluate(() => document.querySelector('[data-page="risk"] .section-title')?.scrollIntoView());
  await sleep(300);
  await shot(`${out}/05-risk-preparation.png`, page);
  log("memoryAfterAssess", memory());

  started = Date.now();
  await page.evaluate(() => { window.location.hash = "/map"; });
  await page.locator('.map-canvas[data-map-state="ready"]').waitFor();
  log("mapReady", `${Date.now() - started} ms`);
  await sleep(3_000);
  await shot(`${out}/06-map.png`, page);
  // Frame rate while panning with a real finger-like swipe.
  await page.evaluate(() => {
    window.__frames = 0;
    window.__counting = true;
    const tick = () => { if (window.__counting) { window.__frames += 1; requestAnimationFrame(tick); } };
    requestAnimationFrame(tick);
  });
  const panStart = Date.now();
  for (let i = 0; i < 4; i += 1) {
    adb("shell", "input", "swipe", "200", "900", "560", "700", "500");
    adb("shell", "input", "swipe", "560", "700", "200", "900", "500");
  }
  const frames = await page.evaluate(() => { window.__counting = false; return window.__frames; });
  log("mapPanFps", Math.round(frames / ((Date.now() - panStart) / 1000)));
  const terrain = page.getByRole("button", { name: "Terrain", exact: true });
  if (await terrain.count()) {
    await terrain.click();
    await sleep(3_000);
    await shot(`${out}/07-map-terrain.png`, page);
  }
  await page.getByRole("button", { name: "Legend and layers", exact: true }).click();
  await sleep(500);
  await shot(`${out}/08-map-legend.png`, page);
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  log("memoryMap", memory());

  await page.evaluate(() => { window.location.hash = "/trip"; });
  await sleep(800);
  await shot(`${out}/09-trip.png`, page);
  await page.locator(".sos-pill").click();
  await sleep(500);
  await shot(`${out}/10-sos.png`, page);

  await page.evaluate(() => { window.location.hash = "/assistant"; });
  const assistant = page.locator('[data-page="assistant"]');
  await assistant.getByRole("textbox", { name: "Your question" }).fill("What is Bozzhyra?");
  started = Date.now();
  await assistant.getByRole("button", { name: "Ask", exact: true }).click();
  await assistant.locator(".citation-button").first().waitFor();
  log("ask", `${Date.now() - started} ms`);
  await shot(`${out}/11-assistant.png`, page);

  await page.evaluate(() => { window.location.hash = "/vehicle"; });
  await sleep(600);
  await shot(`${out}/12-vehicle.png`, page);

  for (const language of languages) {
    await page.evaluate(lang => { window.location.hash = "/settings"; return lang; }, language);
    await page.locator('[data-page="settings"]').getByRole("button", { name: { kk: "Қазақша", ru: "Русский", en: "English" }[language], exact: true }).click();
    for (const name of ["plan", "risk"]) {
      await page.evaluate(target => { window.location.hash = `/${target}`; window.scrollTo(0, 0); }, name);
      await sleep(600);
      await shot(`${out}/lang-${language}-${name}.png`, page);
    }
  }
  log("jsHeapMB", await page.evaluate(() => Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6)));
} finally {
  await browser.close().catch(() => {});
  const crashes = execFileSync(process.env.ADB ?? `${process.env.LOCALAPPDATA}/Android/Sdk/platform-tools/adb.exe`,
    ["-s", process.env.ANDROID_SERIAL ?? "BUWOJ75DI7NNOF7P", "logcat", "-d", "-b", "crash"], { encoding: "utf8" });
  log("crashBuffer", crashes.trim() ? crashes.trim().slice(0, 2000) : "empty");
}
