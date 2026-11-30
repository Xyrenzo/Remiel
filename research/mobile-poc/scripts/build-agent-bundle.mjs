// Builds the PSP agent bundle that BOTH the WebView (V8) and TripAgentService (QuickJS) load:
// research/r4b-quickjs-parity/core/psp.ts -> public/agent/core.iife.js (global `SafeTripCore`).
// No source copy: the TS is bundled from its original location. Prints the parity hash (must be d4c7862e495fc61c).
import { build } from "rolldown";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";
const out = "public/agent/core.iife.js";
mkdirSync("public/agent", { recursive: true });
await build({ input: "../r4b-quickjs-parity/core/psp.ts", output: { file: out, format: "iife", name: "SafeTripCore" }, logLevel: "warn" });
const src = readFileSync(out, "utf8");
const ctx = vm.createContext({}); vm.runInContext(src, ctx);
const res = vm.runInContext("JSON.stringify({ sim: SafeTripCore.simulate(80), reach: SafeTripCore.reach(20000, 100000, 42, 3000) })", ctx);
const h = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const report = { bundle: out, bundler: "rolldown (vite 8)", bundle_bytes: src.length, bundle_sha16: h(src), parity_sha16_node: h(res), expected: "d4c7862e495fc61c", identical: h(res) === "d4c7862e495fc61c", output_bytes: res.length };
writeFileSync("public/agent/agent-bundle.json", JSON.stringify(report, null, 1));
console.log(JSON.stringify(report));
if (!report.identical) process.exit(1);
