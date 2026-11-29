// Usage: node bench_llm.mjs <gguf_path> [threads=4]   (run with cwd = research_r2/llm so node-llama-cpp resolves)
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(process.cwd() + '/');
const { getLlama, LlamaChatSession, QwenChatWrapper } = await import(pathToFileURL(require.resolve('node-llama-cpp')).href);
const [modelPath, threads = '4'] = process.argv.slice(2);
const mb = () => +(process.memoryUsage().rss / 1e6).toFixed(0);
let peak = mb(); const iv = setInterval(() => { peak = Math.max(peak, mb()); }, 50);
let t = performance.now();
const llama = await getLlama({ gpu: false, build: 'never' });
const model = await llama.loadModel({ modelPath, gpuLayers: 0 });
const loadMs = performance.now() - t;
const ctx = await model.createContext({ contextSize: 2048, threads: +threads });
const rssLoad = mb();
const SYS = `You are an offline tourist assistant for Mangystau. Reply ONLY in the language given by LANG (kk = Kazakh in Cyrillic script, ru = Russian, en = English). Use ONLY the statements in FACTS; translate them faithfully, never add, negate or invent anything. At most 2 short sentences. If FACTS do not answer the QUESTION, reply exactly: kk: "Базада бұл туралы мәлімет жоқ." / ru: "В базе нет этих сведений." / en: "The database has no information on this."

Example:
FACTS: [kb:place:x#hours] Музей открыт ежедневно с 9:00 до 18:00.
LANG: kk
QUESTION: Мұражай қашан ашық?
ANSWER: Мұражай күн сайын сағат 9:00-ден 18:00-ге дейін ашық.`;
const tasks = [
  { name: 'kk_rules', lang: 'kk', q: 'Бекет ата мешітіне қандай киіммен баруға болады?',
    facts: '[kb:place:beket_ata#rules] Подземная мечеть Бекет-Ата — действующая святыня. Правила посещения: закрытая одежда, женщинам покрыть голову, внутри не шуметь, не курить и не распивать алкоголь, фотографировать только с разрешения.\n[kb:place:beket_ata#access] Мечеть находится в урочище Огланды. Дорога идёт от Жанаозена через Сенек, последний участок — грунтовка.' },
  { name: 'kk_sunset_calc', lang: 'kk', q: 'Күн батқанша жетеміз бе?',
    facts: '[calc:T-001#route] arrival=16:00 (UTC+5); sunset=17:00; margin=60 min; before_sunset=true' },
  { name: 'kk_abstain', lang: 'kk', q: 'Бозжыраға кіру билеті қанша тұрады?',
    facts: '[kb:place:bozzhyra#safety] Края обрывов осыпаются, не подъезжайте к кромке чинка. Мобильной связи нет.' },
  { name: 'en_rules', lang: 'en', q: 'what should I wear at beket ata?',
    facts: '[kb:place:beket_ata#rules] Подземная мечеть Бекет-Ата — действующая святыня. Правила посещения: закрытая одежда, женщинам покрыть голову, внутри не шуметь, не курить и не распивать алкоголь, фотографировать только с разрешения.' },
];
const out = [];
for (const task of tasks) {
  const seq = ctx.getSequence();
  const session = new LlamaChatSession({ contextSequence: seq, systemPrompt: SYS, chatWrapper: new QwenChatWrapper({ thoughts: 'discourage' }) });
  const prompt = `FACTS:\n${task.facts}\n\nLANG: ${task.lang}\nQUESTION: ${task.q}`;
  let first = null; t = performance.now();
  const text = await session.prompt(prompt, { temperature: 0, maxTokens: 120, onTextChunk: () => { if (first === null) first = performance.now(); } });
  const end = performance.now();
  const nTok = model.tokenize(text).length;
  const promptTok = model.tokenize(SYS + prompt).length;
  out.push({ name: task.name, prompt_tokens: promptTok, gen_tokens: nTok, ttft_ms: Math.round(first - t), total_ms: Math.round(end - t), gen_tok_per_s: +(nTok / ((end - first) / 1000)).toFixed(1), text: text.trim() });
  seq.dispose();
}
clearInterval(iv);
console.log(JSON.stringify({ modelPath, threads: +threads, load_ms: Math.round(loadMs), rss_after_load_ctx_mb: rssLoad, rss_peak_mb: Math.max(peak, mb()), results: out }, null, 1));
process.exit(0);
