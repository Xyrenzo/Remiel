// Free-chat evaluation of GGUF candidates with the official llama.cpp server (CPU, 4 threads).
// The prompts are built by the app's own template module and sampled with the app's settings.
//   node research/ai-eval/llm-chat-eval.ts --server <llama-server.exe> --model <file.gguf> \
//        --template gemma4 --name gemma-4-E2B --out <result.json>
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { chatSampling, formatChat, isTemplateName, stopStrings, systemPrompt } from "../../apps/mobile/src/llm/templates.ts";
import type { ChatLanguage, PromptNote } from "../../apps/mobile/src/llm/templates.ts";

interface EvalPrompt {
  id: string; lang: ChatLanguage; category: string; user: string; grounded?: boolean; notes?: PromptNote[];
}

const { values: args } = parseArgs({ options: {
  server: { type: "string" }, model: { type: "string" }, template: { type: "string" }, name: { type: "string" },
  out: { type: "string" }, threads: { type: "string", default: "4" }, port: { type: "string" },
  "max-tokens": { type: "string", default: "256" }, ctx: { type: "string", default: "4096" },
} });
// "jinja" formats with the template stored in the GGUF, for models the app has no template for.
const template = args.template === "jinja" ? "jinja" : isTemplateName(args.template) ? args.template : undefined;
if (!args.server || !args.model || !args.out || !template) {
  throw new Error("--server --model --template --out are required");
}
const { prompts } = JSON.parse(readFileSync(new URL("./llm-chat/prompts.json", import.meta.url), "utf8")) as
  { prompts: EvalPrompt[] };
// A free port per run: Windows lets two servers share a port, which would mix up the models.
const port = args.port ?? await new Promise<string>(resolve => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address() as { port: number };
    probe.close(() => resolve(String(port)));
  });
});
const base = `http://127.0.0.1:${port}`;
const started = Date.now();
const server = spawn(args.server, ["-m", args.model, "-t", args.threads!, "-tb", args.threads!, "-c", args.ctx!,
  "--host", "127.0.0.1", "--port", port, "-ngl", "0", "-np", "1", ...(template === "jinja" ? ["--jinja"] : [])],
{ stdio: ["ignore", "ignore", "pipe"] });
let log = "";
server.stderr.on("data", chunk => { log = (log + chunk).slice(-20_000); });

async function waitReady() {
  while (Date.now() - started < 600_000) {
    if (server.exitCode !== null) throw new Error(`llama-server exited ${server.exitCode}\n${log}`);
    try { if ((await fetch(`${base}/health`)).ok) return; } catch { /* not listening yet */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error("llama-server did not become ready");
}

const peakMb = () => Math.round(Number(execFileSync("powershell", ["-NoProfile", "-Command",
  `(Get-Process -Id ${server.pid}).PeakWorkingSet64`]).toString().trim()) / 1048576);

try {
  await waitReady();
  const loadMs = Date.now() - started;
  const props = await (await fetch(`${base}/props`)).json() as { model_path?: string };
  if (!props.model_path || basename(props.model_path) !== basename(args.model)) {
    throw new Error(`The server on port ${port} serves ${props.model_path}, not ${args.model}`);
  }
  const results = [];
  for (const item of prompts) {
    const system = systemPrompt(item.lang, item.notes ?? [], item.grounded === true);
    const prompt = template !== "jinja" ? formatChat(template, system, [{ role: "user", text: item.user }]) :
      (await (await fetch(`${base}/apply-template`, { method: "POST", body: JSON.stringify({
        messages: [{ role: "system", content: system }, { role: "user", content: item.user }],
        chat_template_kwargs: { enable_thinking: false },
      }) })).json() as { prompt: string }).prompt;
    const response = await fetch(`${base}/completion`, { method: "POST", body: JSON.stringify({
      prompt, n_predict: Number(args["max-tokens"]), cache_prompt: false, seed: 42,
      stop: template === "jinja" ? [] : stopStrings[template],
      temperature: chatSampling.temperature, top_k: chatSampling.topK, top_p: chatSampling.topP, min_p: 0,
      repeat_penalty: chatSampling.repeatPenalty, repeat_last_n: Number(args.ctx), presence_penalty: 0.1,
    }) });
    if (!response.ok) throw new Error(`${item.id}: ${response.status} ${await response.text()}`);
    const body = await response.json() as { content: string; stop_type?: string; timings: Record<string, number> };
    results.push({
      id: item.id, lang: item.lang, category: item.category, text: body.content.trim(),
      truncated: body.stop_type === "limit", prompt_tokens: body.timings.prompt_n!, output_tokens: body.timings.predicted_n!,
      prompt_tps: Math.round(body.timings.prompt_per_second! * 10) / 10,
      decode_tps: Math.round(body.timings.predicted_per_second! * 10) / 10,
    });
    console.log(`${item.id} ${body.timings.predicted_n} tok ${body.timings.predicted_per_second!.toFixed(1)} t/s`);
  }
  const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
  const summary = {
    name: args.name, template, file_bytes: statSync(args.model).size, threads: Number(args.threads),
    ctx: Number(args.ctx), load_ms: loadMs, peak_working_set_mb: peakMb(),
    system_prompt_sha256: createHash("sha256").update(systemPrompt("en")).digest("hex").slice(0, 12),
    decode_tps_median: median(results.map(row => row.decode_tps)),
    prompt_tps_median: median(results.map(row => row.prompt_tps)),
  };
  console.log(JSON.stringify(summary));
  writeFileSync(args.out, `${JSON.stringify({ summary, results }, null, 1)}\n`);
} finally {
  server.kill();
}
