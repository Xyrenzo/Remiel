import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";
import { detectLanguage } from "@remiel/ai";
import { offlineLlm } from "../llm/native.ts";
import type { OfflineLlm, OfflineLlmSources } from "../llm/native.ts";
import { loadPlan, recommendModel, smallerModel } from "../llm/memory.ts";
import type { ManagerSnapshot, ModelEntry, ModelManager } from "../llm/manager.ts";
import type { ChatMessage } from "../llm/chat.ts";
import type { DeviceInfo } from "../llm/ports.ts";
import type { ChatLanguage, TemplateName } from "../llm/templates.ts";
import { chatErrorText, chatStrings, modelErrorText, pauseText } from "../llm/strings.ts";
import type { ChatStrings } from "../llm/strings.ts";
import "../llm/offline-chat.css";

export interface OfflineChatProps extends OfflineLlmSources {
  /** Language of the interface; answers follow the language of the question. */
  language: ChatLanguage;
}

const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;
const templates: readonly TemplateName[] = ["gemma4", "gemma3", "chatml", "chatml-nothink", "llama3"];
const noModels: ManagerSnapshot = { entries: [], imported: { active: false, done: 0, total: -1, error: null } };
const noSubscription = () => () => {};

export function OfflineChat({ language, places, trusted }: OfflineChatProps) {
  const [llm] = useState<OfflineLlm>(() => offlineLlm({ places, trusted }));
  // Keeps the sources of the one long-lived instance current.
  offlineLlm({ places, trusted });
  const t = chatStrings[language];
  const chat = useSyncExternalStore(llm.chat.subscribe, llm.chat.snapshot);
  const models = useSyncExternalStore(
    llm.manager?.subscribe ?? noSubscription, llm.manager?.snapshot ?? (() => noModels));
  const [selected, setSelected] = useState(() => llm.preferences.modelId());
  const [grounded, setGrounded] = useState(() => llm.preferences.grounded());
  const [answerLanguage, setAnswerLanguage] = useState<ChatLanguage | "">("");
  const [question, setQuestion] = useState("");
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [removing, setRemoving] = useState(false);
  const end = useRef<HTMLLIElement>(null);

  useEffect(() => {
    const update = () => {
      if (document.visibilityState !== "visible") return;
      void llm.refresh();
      void llm.manager?.deviceInfo().then(setDevice, () => setDevice(null));
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, [llm]);

  const lastText = chat.messages.at(-1)?.text;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [chat.messages.length, lastText]);

  const installed = models.entries.filter(item => item.state.phase === "installed");
  const all = models.entries.map(item => item.model);
  const isInstalled = (id: string) => installed.some(item => item.model.id === id);
  const recommended = device ? recommendModel(all, device) : null;
  // The user's own choice first; without one, the installed model that suits this phone.
  const active = (installed.find(item => item.model.id === selected) ??
    installed.find(item => item.model.id === recommended?.id) ?? installed[0])?.model;
  const loaded = installed.find(item => item.model.id === chat.loadedId)?.model;

  const options = (text: string, allowLowMemory = false) => ({
    language: answerLanguage || detectLanguage(text), grounded, model: active, allowLowMemory,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || chat.busy || removing) return;
    setQuestion("");
    void llm.chat.send(text, options(text));
  }

  function loadAnyway() {
    const last = chat.messages.findLast(item => item.role === "user");
    if (last) void llm.chat.retry(options(last.text, true));
  }

  // A model that was refused for memory: offer a smaller one, on the phone already or to download.
  const shortfall = chat.error?.memory;
  const refused = shortfall ? all.find(model => model.id === shortfall.modelId) : undefined;
  const room = shortfall && device ? { ...device, availRamBytes: shortfall.availableBytes } : null;
  const smallerReady = refused && room ? smallerModel(refused, all, room, isInstalled) : null;
  const smallerOffer = !smallerReady && refused && room
    ? smallerModel(refused, all.filter(model => model.url !== null), room) : null;

  function askSmaller(id: string) {
    choose(id);
    const last = chat.messages.findLast(item => item.role === "user");
    const model = all.find(item => item.id === id);
    if (last && model) void llm.chat.retry({ ...options(last.text), model });
  }

  // Free memory is read again when a load is refused; the numbers on the cards follow it.
  const refusal = shortfall?.availableBytes;
  useEffect(() => {
    if (refusal !== undefined) void llm.manager?.deviceInfo().then(setDevice, () => {});
  }, [llm, refusal]);

  function choose(id: string) {
    llm.preferences.setModelId(id);
    setSelected(id);
  }

  return <section className="llm" aria-labelledby="llm-title">
    <header>
      <h1 id="llm-title" className="visually-hidden">{t.title}</h1>
      <p>{t.intro}</p>
      <p className="llm-emergency" role="note">{t.emergency}</p>
    </header>

    {llm.manager
      ? <ModelList t={t} language={language} manager={llm.manager} snapshot={models} device={device}
        activeId={active?.id ?? null} open={installed.length === 0} onChoose={choose} busy={chat.busy || removing}
        recommendedId={recommended?.id ?? null} loadedId={chat.loadedId}
        onRemove={async id => {
          setRemoving(true);
          try {
            if (chat.loadedId === id) await llm.chat.release();
            await llm.manager!.remove(id);
          } finally {
            setRemoving(false);
          }
        }} />
      : <p className="llm-note">{t.appOnly}</p>}

    <ol className="llm-messages" aria-live="polite" aria-busy={chat.busy}>
      {chat.messages.length === 0 && <li className="llm-empty">{t.empty}</li>}
      {chat.messages.map(item => <Message key={item.id} t={t} item={item} />)}
      <li ref={end} aria-hidden="true" />
    </ol>

    <div role="status">
      {chat.phase === "loading" && <p className="llm-note">{t.loading}</p>}
      {chat.phase !== "loading" && loaded && <p className="llm-note">{t.ready}: {loaded.name}</p>}
    </div>
    {chat.error && <div role="alert" className="llm-error">
      <p>{chatErrorText[language][chat.error.code]}</p>
      {chat.error.detail && <p><code>{chat.error.detail}</code></p>}
      {shortfall && <p>{t.needs} {gigabytes(shortfall.neededBytes)} · {t.has} {gigabytes(shortfall.availableBytes)}</p>}
      {smallerReady && <button type="button" onClick={() => askSmaller(smallerReady.id)} disabled={chat.busy || removing}>
        {t.useSmaller}: {smallerReady.name}</button>}
      {smallerOffer && <button type="button" disabled={chat.busy || removing}
        onClick={() => { choose(smallerOffer.id); void llm.manager?.download(smallerOffer.id); }}>
        {t.downloadSmaller}: {smallerOffer.name} ({gigabytes(smallerOffer.bytes)})</button>}
      {smallerOffer && <DownloadLine t={t} language={language}
        entry={models.entries.find(item => item.model.id === smallerOffer.id)}
        onMetered={() => void llm.manager?.download(smallerOffer.id, { allowMetered: true })} />}
      {chat.error.code === "low_memory" &&
        <button type="button" className="llm-quiet" onClick={loadAnyway} disabled={chat.busy || removing}>{t.loadAnyway}</button>}
    </div>}

    <form className="llm-composer" onSubmit={submit}>
      <label className="llm-check">
        <input type="checkbox" checked={grounded} onChange={event => {
          setGrounded(event.target.checked);
          llm.preferences.setGrounded(event.target.checked);
        }} />
        <span>{t.ground}<small>{t.groundHint}</small></span>
      </label>
      <label>
        <span>{t.answerLanguage}</span>
        <select value={answerLanguage} onChange={event => setAnswerLanguage(event.target.value as ChatLanguage | "")}>
          <option value="">{t.auto}</option>
          <option value="kk">Қазақша</option>
          <option value="ru">Русский</option>
          <option value="en">English</option>
        </select>
      </label>
      <label>
        <span>{t.question}</span>
        <textarea rows={3} maxLength={2000} value={question} onChange={event => setQuestion(event.target.value)} />
      </label>
      <div className="llm-actions">
        {chat.busy
          ? <button type="button" onClick={() => void llm.chat.stop()}>{t.stop}</button>
          : <button type="submit" disabled={!question.trim() || removing}>{t.send}</button>}
        <button type="button" className="llm-quiet" disabled={chat.busy || chat.messages.length === 0}
          onClick={() => { if (window.confirm(t.clearConfirm)) llm.chat.clear(); }}>{t.clear}</button>
      </div>
    </form>
  </section>;
}

function Message({ t, item }: { t: ChatStrings; item: ChatMessage }) {
  if (item.role === "user") {
    return <li className="llm-message llm-user"><article><h2>{t.you}</h2><p>{item.text}</p></article></li>;
  }
  if (item.role === "knowledge") {
    return <li className="llm-message llm-knowledge">
      <article lang={item.language}>
        <h2>{t.fromKnowledge}</h2>
        <p>{item.text}</p>
        <ul>{item.citations.map(citation => <li key={citation}><code>{citation}</code></li>)}</ul>
        <p><small>{t.knowledgeHint}</small></p>
      </article>
    </li>;
  }
  const state = item.status === "stopped" ? t.stopped : item.status === "limit" ? t.limit :
    item.status === "failed" ? t.failed : item.status === "writing" ? t.writing : null;
  return <li className="llm-message llm-model">
    <article>
      <h2>{item.modelName}</h2>
      <p className="llm-unverified" role="note">{t.fromModel}</p>
      <p lang={item.language}>{item.text}</p>
      {item.status === "writing" && !item.text && <p><small>{t.reading}</small></p>}
      {state && <p><small>{state}</small></p>}
      {item.grounded && (item.notes.length > 0
        ? <details>
          <summary>{t.notesGiven} ({item.notes.length})</summary>
          <ol>{item.notes.map(note => <li key={note.citation} value={note.n}>
            <strong>{note.title}</strong>: {note.text} <code>{note.citation}</code>
            {note.sources.map(url => <span key={url}> <a href={url} target="_blank" rel="noreferrer">{new URL(url).hostname}</a></span>)}
          </li>)}</ol>
        </details>
        : <p><small>{t.noNotes}</small></p>)}
      {item.tokensPerSecond !== null && <p><small>
        {item.tokensPerSecond.toFixed(1)} {t.tokensPerSecond}
        {item.firstTokenSeconds != null && ` · ${t.firstWord} ${item.firstTokenSeconds.toFixed(0)} ${t.seconds}`}
      </small></p>}
    </article>
  </li>;
}

interface ModelListProps {
  t: ChatStrings;
  language: ChatLanguage;
  manager: ModelManager;
  snapshot: ManagerSnapshot;
  device: DeviceInfo | null;
  activeId: string | null;
  open: boolean;
  busy: boolean;
  onChoose: (id: string) => void;
  onRemove: (id: string) => Promise<void>;
  recommendedId: string | null;
  loadedId: string | null;
}

/** State of a download started from the memory warning, outside the model list. */
function DownloadLine({ t, language, entry, onMetered }: {
  t: ChatStrings; language: ChatLanguage; entry: ModelEntry | undefined; onMetered: () => void;
}) {
  const state = entry?.state;
  if (state?.phase === "downloading") {
    return <p role="status">{t.downloading}: {gigabytes(state.done)} / {gigabytes(state.total)}</p>;
  }
  if (state?.phase === "verifying") return <p role="status">{t.verifying}</p>;
  if (state?.phase !== "absent" || !state.error) return null;
  return <p>{modelErrorText[language][state.error]}
    {state.error === "wifi_required" && <button type="button" onClick={onMetered}>{t.downloadMobile}</button>}</p>;
}

function ModelList(props: ModelListProps) {
  const { t, manager, snapshot, device } = props;
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const { imported } = snapshot;
  return <details className="llm-models" open={expanded ?? props.open}
    onToggle={event => {
      const next = event.currentTarget.open;
      if (next !== (expanded ?? props.open)) setExpanded(next);
    }}>
    <summary>{t.models}</summary>
    {device && <p className="llm-note">
      {t.thisPhone}: {gigabytes(device.totalRamBytes)} RAM, {gigabytes(device.availRamBytes)} {t.freeMemory},
      {" "}{gigabytes(device.freeStorageBytes)} {t.freeSpace}
    </p>}
    <ul>{snapshot.entries.map(entry => <ModelCard key={entry.model.id} entry={entry} {...props} />)}</ul>
    {imported.active
      ? <p role="status">{t.importing}: {gigabytes(imported.done)}
        {imported.total > 0 && ` / ${gigabytes(imported.total)}`}
        <button type="button" onClick={() => void manager.cancelImport()}>{t.cancel}</button></p>
      : <button type="button" disabled={props.busy}
        onClick={() => void manager.importFile().then(id => { if (id) props.onChoose(id); })}>
        {t.importFile}</button>}
    {imported.error && <p role="alert">{imported.error}</p>}
  </details>;
}

function ModelCard({ entry, t, language, manager, device, activeId, onChoose, onRemove, busy, recommendedId, loadedId }:
  ModelListProps & { entry: ModelEntry }) {
  const { model, state } = entry;
  const tier = { default: t.tierDefault, light: t.tierLight, mini: t.tierMini, alternative: t.tierAlternative,
    imported: t.tierImported }[model.tier];
  const plan = device ? loadPlan(model, device) : null;
  const tooSmall = plan?.verdict === "too_small";
  // A model already in memory has taken the room it needs, so the free memory says nothing about it.
  const slow = plan?.verdict === "low_memory" && loadedId !== model.id;
  const [removeFailed, setRemoveFailed] = useState(false);
  const remove = async () => {
    if (!window.confirm(t.removeConfirm)) return;
    setRemoveFailed(false);
    try { await onRemove(model.id); } catch { setRemoveFailed(true); }
  };

  return <li className="llm-model-card">
    <h2>{model.name} <small>{tier}</small></h2>
    {recommendedId === model.id && <p className="llm-recommended">{t.recommended}</p>}
    <dl>
      <div><dt>{t.size}</dt><dd>{gigabytes(model.bytes)}</dd></div>
      <div><dt>{t.ramNeeded}</dt><dd>{model.minRamGb} {t.gbRam}</dd></div>
      {plan && <div><dt>{t.memoryNeed}</dt><dd>≈ {gigabytes(plan.neededBytes)}</dd></div>}
      {model.license && <div><dt>{t.licence}</dt><dd>
        {model.licenseUrl ? <a href={model.licenseUrl} target="_blank" rel="noreferrer">{model.license}</a> : model.license}
      </dd></div>}
    </dl>
    {model.notice && <p><small>{model.notice}</small></p>}
    {tooSmall && <p className="llm-error">{t.tooSmall}</p>}
    {slow && <p className="llm-error">{t.verySlow}</p>}
    {removeFailed && <p role="alert" className="llm-error">{modelErrorText[language].io}</p>}

    {state.phase === "absent" && <>
      {state.error && <p role="alert" className="llm-error">
        {modelErrorText[language][state.error]}
        {state.error === "no_space" && state.detail && ` (${gigabytes(Number(state.detail))})`}
      </p>}
      {model.url && state.error !== "corrupt" &&
        <button type="button" disabled={tooSmall} onClick={() => void manager.download(model.id)}>{t.download}</button>}
      {state.error === "wifi_required" && <button type="button"
        onClick={() => void manager.download(model.id, { allowMetered: true })}>
        {t.downloadMobile} ({gigabytes(model.bytes)})</button>}
      {(state.error === "corrupt" || model.tier === "imported") &&
        <button type="button" disabled={busy} onClick={() => void remove()}>{t.remove}</button>}
    </>}

    {state.phase === "downloading" && <div role="status">
      <p>{t.downloading}: {gigabytes(state.done)} / {gigabytes(state.total)}
        {state.waiting && ` — ${pauseText[language][state.waiting]}`}</p>
      <progress max={state.total} value={state.done} />
      <p><small>{t.downloadBackground} {t.cancelNote}</small></p>
      <button type="button" onClick={() => void manager.cancel(model.id)}>{t.cancel}</button>
    </div>}

    {state.phase === "verifying" && <div role="status">
      <p>{t.verifying}</p>
      <progress max={state.total} value={state.done} />
    </div>}

    {state.phase === "installed" && <>
      <p>{t.installed}</p>
      <label className="llm-check">
        <input type="radio" name="llm-model" checked={activeId === model.id} onChange={() => onChoose(model.id)} />
        <span>{t.use}</span>
      </label>
      {model.tier === "imported" && <label>
        <span>{t.template}</span>
        <select value={model.template} onChange={event => manager.setTemplate(model.id, event.target.value as TemplateName)}>
          {templates.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>}
      <button type="button" className="llm-quiet" disabled={busy} onClick={() => void remove()}>{t.remove}</button>
    </>}
  </li>;
}
