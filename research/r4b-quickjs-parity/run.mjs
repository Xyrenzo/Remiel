import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { newQuickJSWASMModule, RELEASE_SYNC } from 'quickjs-emscripten';
const src = readFileSync('dist/core.iife.js', 'utf8');
const call = `JSON.stringify({ sim: SafeTripCore.simulate(80), reach: SafeTripCore.reach(20000, 100000, 42, 3000) })`;
const h = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
// Node (V8 JIT)
const ctx = vm.createContext({}); vm.runInContext(src, ctx);
let t0 = performance.now(); const outNode = vm.runInContext(call, ctx); const tNode = performance.now() - t0;
// QuickJS (bytecode interpreter, compiled to WASM here; on Android it is native arm64 — same engine, faster than WASM)
const QJS = await newQuickJSWASMModule(RELEASE_SYNC);
const rt = QJS.newRuntime(); rt.setMemoryLimit(256 * 1024 * 1024); const q = rt.newContext();
q.unwrapResult(q.evalCode(src)).dispose();
t0 = performance.now(); const r = q.unwrapResult(q.evalCode(call)); const outQ = q.getString(r); r.dispose(); const tQ = performance.now() - t0;
// step() latency alone in QuickJS
t0 = performance.now(); for (let i = 0; i < 200; i++) q.unwrapResult(q.evalCode('SafeTripCore.simulate(1)')).dispose(); const tStep = (performance.now() - t0) / 200;
console.log(JSON.stringify({ node_ms: +tNode.toFixed(1), qjs_ms: +tQ.toFixed(1), qjs_single_step_ms: +tStep.toFixed(3), identical: outNode === outQ, sha_node: h(outNode), sha_qjs: h(outQ), bytes: outNode.length, reach: JSON.parse(outNode).reach, effects_sample: JSON.parse(JSON.parse(outNode).sim).effects.slice(27, 29) }, null, 1));
q.dispose(); rt.dispose();
