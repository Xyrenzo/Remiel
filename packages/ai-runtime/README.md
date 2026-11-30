# Офлайн‑адаптеры для Android

Импортируйте `E5_SMALL` из `@remiel/ai-runtime` и фабрики из `@remiel/ai-runtime/android`. Передавайте экземпляры плагинов Capacitor и подготовленные локальные файлы. Адаптеры реализуют `Embedder` и `LlmRuntime` из `@remiel/contracts/ai-runtime`.

```ts
const embedder = createAndroidEmbedder(plugins.Embedder, {
  path: 'Xenova/multilingual-e5-small/onnx/model_quantized.onnx',
  sha256: 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193',
  threads: 4,
}, { tokenizer, config: tokenizerConfig }, E5_SMALL);
const answers = await answerQuestions(questions, {
  places, calculate, onCalculation, embedder, denseIndex,
  features: { 'ai.dense': true },
  onRuntimeError: reportRuntimeError,
});
```

- Загружайте `tokenizer.json` и `tokenizer_config.json` той же ревизии, что и модель. Передавайте разобранный `data/kb/dense_index.e5-small.json` как `denseIndex`. Индекс должен соответствовать тому же `data/kb/places.jsonl`. Контрольные суммы находятся в `data/manifests/models.json`.
- Путь модели относится к каталогу моделей приложения. Нативная сторона проверяет SHA-256 и выполняет ONNX с усреднением выходных векторов. TypeScript добавляет префиксы `query: ` или `passage: `, ограничивает вход 256 токенами и нормализует вектор. Индекс BGE-M3 предназначен для другой модели.
- Для экспериментального режима передайте `mode: 'experiment'`, `features: { 'ai.dense': true, 'ai.llm': true }` и `llm: createAndroidLlm(modelId, plugins.LlmRuntime, { path, sha256, threads: 4, nCtx: 2048 })`. Нативный `status()` должен сообщать `supportsGrammar: true`, а каждый `complete()` должен применить переданную GBNF‑грамматику и вернуть `grammarApplied: true` при её применении. Дополнительный `systemPrompt` передаётся в нативный шаблон чата. До поддержки грамматики пайплайн возвращает проверенный шаблон или отказ.
- Переиспользуйте адаптеры между запросами. Вызовите `dispose()` каждого адаптера при смене модели или завершении работы. Для отмены передавайте `AbortSignal` в `answerQuestions`.
- Если мобильный код использует `askJsonlWithCalc` из `@remiel/cli`, этим API владеет S1. Для подключения модели через этот вход нужны параметры `embedder`, `denseIndex` и опциональный режим эксперимента на стороне S1.
