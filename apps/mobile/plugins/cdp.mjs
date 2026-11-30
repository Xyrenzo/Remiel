// Drives the app's WebView on a USB-connected phone over Chrome DevTools (debug APK only).
// Usage: node plugins/cdp.mjs <script.mjs>  — the script's default export gets { page, adb, shot }.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const serial = process.env.ANDROID_SERIAL ?? "BUWOJ75DI7NNOF7P";
/** The emulator build installs as kz.remiel.emu (see android/app/build.gradle). */
const appId = process.env.REMIEL_APP_ID ?? "kz.remiel";
const adbPath = process.env.ADB ?? `${process.env.LOCALAPPDATA}/Android/Sdk/platform-tools/adb.exe`;
export const adb = (...args) => execFileSync(adbPath, ["-s", serial, ...args], { encoding: "utf8", maxBuffer: 64 << 20 });
const adbRaw = (...args) => execFileSync(adbPath, ["-s", serial, ...args], { maxBuffer: 64 << 20 });

export async function connect(port = 9223) {
  const pid = adb("shell", "pidof", appId).trim().split(/\s+/)[0];
  if (!pid) throw new Error(`${appId} is not running`);
  adb("forward", `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}`);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page = browser.contexts().flatMap(context => context.pages())
    .find(candidate => candidate.url().startsWith("https://localhost") || candidate.url().startsWith("http://localhost"));
  if (!page) throw new Error("app page not found");
  return { browser, page, pid };
}

/**
 * PNG of the real screen (status bar included), written to `file`. With `page`, the image is scaled to
 * `width` CSS pixels inside the phone's WebView (canvas), so committed screenshots stay small.
 */
export async function shot(file, page, width = 360) {
  mkdirSync(dirname(resolve(file)), { recursive: true });
  let png = adbRaw("exec-out", "screencap", "-p");
  if (page) {
    const scaled = await page.evaluate(async ([data, target]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = target;
      canvas.height = Math.round(image.height * target / image.width);
      const context = canvas.getContext("2d");
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png").split(",")[1];
    }, [png.toString("base64"), width]);
    png = Buffer.from(scaled, "base64");
  }
  writeFileSync(file, png);
  return png.length;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const script = process.argv[2];
  const { browser, page, pid } = await connect();
  try {
    const run = (await import(pathToFileURL(resolve(script)).href)).default;
    await run({ page, adb, shot, pid });
  } finally {
    await browser.close().catch(() => {});
  }
}
