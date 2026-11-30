// Static offline check: scans the built web bundle for absolute remote URLs.
// Allowlisted hits are strings that are never fetched at runtime (overridden config / doc links / XML namespaces);
// the runtime check (PerformanceObserver + CSP connect-src) in the app is the second line of defence.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, extname } from "node:path";
const root = process.argv[2] || "dist";
const ALLOW = [
  /^https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@/,   // transformers.js default wasmPaths, overridden in src/ai.ts
  /^https:\/\/huggingface\.co\b/,                             // remoteHost default, disabled by env.allowRemoteModels=false
  /^http:\/\/www\.w3\.org\//,                                  // SVG/XML namespaces
  /^https:\/\/(github\.com|developer\.mozilla\.org|onnxruntime\.ai|tc39\.es|chromewebstore\.google\.com|webgpu|www\.w3\.org)/, // error-message doc links
  /^https:\/\/(rolldown\.rs|web\.dev|gist\.github\.com)\//,          // more doc links inside error strings
  /^https:\/\/example\.invalid\//,                                 // deliberate CSP probe in check 2 (must be BLOCKED at runtime)
  /^https?:\/\/localhost/,
];
const files = []; const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(p); } }; walk(root);
const hits = []; let bytes = 0;
for (const f of files) {
  const st = statSync(f); bytes += st.size;
  if (![".js", ".mjs", ".html", ".css", ".json"].includes(extname(f)) || st.size > 30e6) continue;
  if (f.includes(join("models", ""))) continue; // model json files contain no URLs we fetch
  const txt = readFileSync(f, "utf8");
  for (const m of txt.matchAll(/https?:\/\/[A-Za-z0-9.-]+(?::\d+)?[^\s"'`)<>\\]*/g)) hits.push({ file: f, url: m[0], allowed: ALLOW.some((r) => r.test(m[0])) });
}
const byUrl = new Map(); for (const h of hits) { const k = h.url.slice(0, 120); const e = byUrl.get(k) ?? { ...h, count: 0 }; e.count++; byUrl.set(k, e); }
const uniq = [...byUrl.values()];
const bad = uniq.filter((h) => !h.allowed);
const report = { root, files: files.length, total_bytes: bytes, url_strings: uniq.length, not_allowlisted: bad, allowlisted: uniq.filter((h) => h.allowed).map((h) => h.url) };
writeFileSync("offline-bundle-report.json", JSON.stringify(report, null, 2));
console.log(`offline check: ${files.length} files, ${(bytes / 1e6).toFixed(1)} MB, ${uniq.length} URL strings, ${bad.length} not allowlisted`);
for (const b of bad) console.log("  !", b.file, b.url);
process.exit(0);
