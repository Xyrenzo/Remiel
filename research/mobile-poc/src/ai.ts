// 10. Local AI feasibility — measured, not guessed.
// (a) transformers.js 4.x + onnxruntime-web (WASM, single thread: no crossOriginIsolated in Capacitor)
//     loading Xenova/multilingual-e5-small q8 from BUNDLED assets (public/models -> APK assets).
// (b) native ONNX Runtime Android (Kotlin plugin OrtEmbed) on the SAME .onnx file, fed with ids from the JS tokenizer.
import { Capacitor } from "@capacitor/core";
import { CheckError, line } from "./log.ts";
import { OrtEmbed } from "./native.ts";
// Same file the onnxruntime-web bundle references via new URL(..., import.meta.url) -> Vite emits ONE copy.
import ortWasmUrl from "../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url";

type Out = { status?: "ok" | "partial" | "error" | "skipped"; reason?: string; data?: unknown };
const MODEL = "Xenova/multilingual-e5-small";
const ASSET_PATH = `public/models/${MODEL}/onnx/model_quantized.onnx`;

const PASSAGES = [
  "passage: При поломке автомобиля в степи оставайтесь у машины, экономьте воду и включите аварийку.",
  "passage: Жаңаөзен — Шетпе жолында жанармай құю бекеттері сирек, бакты толтырып алыңыз.",
  "passage: Sandstorms reduce visibility to a few meters; pull over, turn on hazard lights and wait.",
  "passage: Для поездки на Бозжыру берите не менее 5 литров воды на человека в сутки.",
  "passage: Если нет мобильной связи, SMS с координатами может уйти при кратком появлении сети.",
];
const QUERIES = [
  "query: что делать если сломалась машина",
  "query: жанармай қайда бар",
  "query: visibility in a dust storm",
  "query: сколько воды брать",
  "query: нет связи как отправить SOS",
];

let extractor: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
let passageVecs: number[][] = [];
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const mem = () => { const m = (performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory; return m ? { used_mb: Math.round(m.usedJSHeapSize / 1e6), limit_mb: Math.round(m.jsHeapSizeLimit / 1e6) } : null; };

export async function checkTransformersJs(): Promise<Out> {
  const t0 = performance.now();
  const { pipeline, env } = await import("@huggingface/transformers");
  const importMs = Math.round(performance.now() - t0);
  env.allowRemoteModels = false;          // hard offline: never contact huggingface.co
  env.allowLocalModels = true;
  env.localModelPath = "/models/";        // -> https://localhost/models/<id>/...
  env.useBrowserCache = false;
  const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number; simd?: boolean } };
  if (onnx.wasm) {
    // Override transformers.js' default (cdn.jsdelivr.net). No "mjs": the factory is embedded in the ORT bundle.
    onnx.wasm.wasmPaths = { wasm: new URL(ortWasmUrl, location.href).href };
    onnx.wasm.numThreads = (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency) : 1;
  }
  const mem0 = mem();
  const tl = performance.now();
  extractor = await pipeline("feature-extraction", MODEL, { dtype: "q8", device: "wasm" });
  const loadMs = Math.round(performance.now() - tl);
  line(`transformers.js model loaded in ${loadMs} ms`);
  const tp = performance.now();
  passageVecs = (await extractor(PASSAGES, { pooling: "mean", normalize: true })).tolist();
  const passMs = Math.round(performance.now() - tp);
  await extractor(["query: прогрев"], { pooling: "mean", normalize: true }); // warm-up
  const rows = [];
  const lat: number[] = [];
  for (const q of QUERIES) {
    const tq = performance.now();
    const v = (await extractor([q], { pooling: "mean", normalize: true })).tolist()[0] as number[];
    const ms = performance.now() - tq; lat.push(ms);
    const scores = passageVecs.map((p) => dot(p, v));
    const top = scores.indexOf(Math.max(...scores));
    rows.push({ q, ms: Math.round(ms), top1: top, cos: +scores[top].toFixed(3) });
  }
  const sorted = [...lat].sort((a, b) => a - b);
  const expectedTop = [0, 1, 2, 3, 4];
  const hits = rows.filter((r, i) => r.top1 === expectedTop[i]).length;
  return {
    reason: `load ${loadMs} ms, query p50 ${Math.round(sorted[Math.floor(sorted.length / 2)])} ms, top1 ${hits}/${rows.length}`,
    data: { model: MODEL, dtype: "q8", backend: "onnxruntime-web wasm (asyncify build)", wasm_url: ortWasmUrl, threads: onnx.wasm?.numThreads, import_ms: importMs, load_ms: loadMs, passages_5_ms: passMs, query_ms: { p50: Math.round(sorted[Math.floor(sorted.length / 2)]), max: Math.round(sorted.at(-1)!), all: lat.map(Math.round) }, top1_hits: hits, rows, mem_before: mem0, mem_after: mem(), webgpu_in_webview: "gpu" in navigator },
  };
}

export async function checkNativeOrt(): Promise<Out> {
  if (!Capacitor.isNativePlatform()) throw new CheckError("skipped", "native only");
  if (!extractor) await checkTransformersJs();   // need the JS tokenizer + reference vectors
  const tok = extractor.tokenizer;
  const loaded = await OrtEmbed.load({ assetPath: ASSET_PATH, threads: Math.min(4, navigator.hardwareConcurrency || 4) });
  line(`native ORT loaded in ${loaded.load_ms} ms`);
  const rows = [];
  const lat: number[] = [];
  for (const q of ["query: прогрев", ...QUERIES]) {
    const enc = tok(q, { add_special_tokens: true });
    const ids = Array.from(enc.input_ids.data as BigInt64Array, Number);
    const mask = Array.from(enc.attention_mask.data as BigInt64Array, Number);
    const r = await OrtEmbed.embed({ inputIds: ids, attentionMask: mask });
    if (q.includes("прогрев")) continue;
    lat.push(r.ms);
    const ref = (await extractor([q], { pooling: "mean", normalize: true })).tolist()[0] as number[];
    const scores = passageVecs.map((p) => dot(p, r.embedding));
    rows.push({ q, tokens: ids.length, native_ms: r.ms, cos_vs_wasm: +dot(ref, r.embedding).toFixed(5), top1: scores.indexOf(Math.max(...scores)) });
  }
  const sorted = [...lat].sort((a, b) => a - b);
  const minCos = Math.min(...rows.map((r) => r.cos_vs_wasm));
  return {
    status: minCos > 0.99 ? "ok" : "partial",
    reason: `native load ${loaded.load_ms} ms, query p50 ${Math.round(sorted[Math.floor(sorted.length / 2)])} ms, min cos(native,wasm)=${minCos.toFixed(4)}`,
    data: { loaded, query_ms: { p50: sorted[Math.floor(sorted.length / 2)], max: sorted.at(-1), all: lat }, rows },
  };
}
