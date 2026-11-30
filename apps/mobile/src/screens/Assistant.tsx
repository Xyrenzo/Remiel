import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { isLanguage, languages } from "../i18n/index.ts";
import type { Language, TextKey, Translate } from "../i18n/index.ts";
import { rephrase } from "../domain/online.ts";
import { citationKind, initialContext } from "../domain/assistant.ts";
import type { Answer, Citation } from "../domain/assistant.ts";
import { formatTripTime, localToTripTime } from "../domain/trip.ts";
import type { TripInput } from "../domain/trip.ts";
import type { MobileServices } from "../services.ts";
import { SendHorizontal } from "lucide-react";
import { Field, Icon, Notice, Panel, RecordContent, SelectField } from "../ui.tsx";

const examples = ["askSunset", "askFuel", "askRules"] as const;

interface Exchange {
  id: string;
  question: string;
  answer: Answer;
  online?: OnlineState;
}

type OnlineState = { phase: "pending" } | { phase: "done"; text: string } | { phase: "kept"; note: TextKey | null };

/** What to say when the offline answer stays; null when there is nothing worth saying. */
function keptNote(reason: string | undefined, status: number | undefined): TextKey | null {
  if (reason === "no_key") return "onlineAddKey";
  if (reason === "http_error") {
    if (status === 401 || status === 403) return "onlineKeyRejected";
    if (status === 400 || status === 404) return "onlineCheckModel";
    return "onlineKept";
  }
  return reason && !["disabled", "offline", "abstained", "nothing_to_rephrase", "cancelled"].includes(reason)
    ? "onlineKept" : null;
}

const noTrip: TripInput = { trip_id: "", days: [] };

export function Assistant({ t, trip: plannedTrip, services, ready, online }: {
  t: Translate; trip: TripInput | null; services: MobileServices; ready: boolean;
  /** The model for online rephrasing, or null while it is switched off. */
  online: string | null;
}) {
  const trip = plannedTrip ?? noTrip;
  const [question, setQuestion] = useState("");
  const [lang, setLang] = useState<Language | "">("");
  const [override, setOverride] = useState<Partial<{ node: string; target: string; now: string }>>({});
  const [chat, setChat] = useState<Exchange[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [citation, setCitation] = useState<Citation | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const questionField = useRef<HTMLTextAreaElement>(null);
  const inFlight = useRef(false);
  const rephrasing = useRef<AbortController | null>(null);
  useEffect(() => () => rephrasing.current?.abort(), []);
  const context = initialContext(trip);
  const node = override.node ?? context.node;
  const target = override.target ?? context.target;
  const now = override.now ?? formatTripTime(context.now).replace(" ", "T");

  /** The offline answer is already on screen; this only replaces the wording when every check passes. */
  async function improve(id: string, text: string, answer: Answer, model: string) {
    rephrasing.current?.abort();
    const controller = new AbortController();
    rephrasing.current = controller;
    const update = (state: OnlineState | undefined) => setChat(previous => previous.map(entry => {
      if (entry.id !== id) return entry;
      const next: Exchange = { id: entry.id, question: entry.question, answer: entry.answer };
      return state ? { ...next, online: state } : next;
    }));
    if (!navigator.onLine || answer.abstained) return;
    update({ phase: "pending" });
    const apiKey = await services.onlineKeys.read().catch(() => null);
    const result = await rephrase(text, answer.evidence, services.kbPlaces(), {
      apiKey, model, online: navigator.onLine, signal: controller.signal,
      fetch: (url, init) => window.fetch(url, init),
    });
    if (result.source === "online") return update({ phase: "done", text: result.answer.answer });
    const note = keptNote(result.reason, result.status);
    update(note ? { phase: "kept", note } : undefined);
  }

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(false);
    const qid = `Q-${chat.length + 1}`;
    try {
      const answer = await services.ask({
        qid, lang: lang || undefined, question: text,
        context: {
          trip_id: context.trip_id, node: node.trim(), target: target.trim(),
          now: override.now === undefined ? context.now : localToTripTime(now),
        },
      }, trip);
      setChat(previous => [...previous, { id: qid, question: text, answer }]);
      setQuestion("");
      if (online) void improve(qid, text, answer, online);
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function openCitation(record: Citation) {
    setCitation(record);
    dialog.current?.showModal();
  }

  return <div className="stack-lg">
    {!ready && <Notice>{t("regionLoading")}</Notice>}
    <div className="chat" aria-live="polite">
      {!chat.length && <div className="card">
        <p>{t("assistantIntro")}</p>
        <p className="small muted">{t("assistantOffline")}</p>
      </div>}
      {chat.map(exchange => <article className="chat-exchange" key={exchange.id}>
        <p className="chat-question">{exchange.question}</p>
        <Panel>
          {exchange.answer.abstained && <p className="segment-tag" data-abstained>{t("abstained")}</p>}
          {exchange.online?.phase === "done" ? <div data-online-answer>
            <p className="chat-answer" lang={exchange.answer.language}>{exchange.online.text}</p>
            <p className="small muted">{t("onlineLabel")}</p>
            <details><summary>{t("onlineShowOffline")}</summary>
              <p className="chat-answer" lang={exchange.answer.language}>{exchange.answer.text}</p>
            </details>
          </div> : <p className="chat-answer" lang={exchange.answer.language}>{exchange.answer.text}</p>}
          {exchange.online?.phase === "pending" && <p className="small muted" role="status">{t("onlineRephrasing")}</p>}
          {exchange.online?.phase === "kept" && exchange.online.note && <p className="small muted">{t(exchange.online.note)}</p>}
          {exchange.answer.language !== "en" && <span className="translation-mark" data-status="machine_translated">{t("translation")}</span>}
          {exchange.answer.citations.length > 0 && <div className="citation-list">
            <h3>{t("citations")}</h3>
            {exchange.answer.citations.map(record => <button className="citation-button" type="button" key={record.uri}
              onClick={() => openCitation(record)}>{record.uri}</button>)}
          </div>}
        </Panel>
      </article>)}
      {failed && <Notice error>{t("needFact")}</Notice>}
    </div>
    <div className="examples" aria-label={t("examples")}>
      {examples.map(example => <button type="button" key={example} disabled={busy} onClick={() => {
        setQuestion(t(example));
        questionField.current?.focus();
      }}>{t(example)}</button>)}
    </div>
    <form onSubmit={ask} className="stack">
      <fieldset disabled={busy || !ready}>
        <div className="composer">
          <textarea ref={questionField} rows={1} value={question} required maxLength={2_000} aria-label={t("question")}
            placeholder={t("question")} onChange={event => setQuestion(event.target.value)} />
          <button type="submit" aria-label={t(busy ? "asking" : "ask")}><Icon icon={SendHorizontal} /></button>
        </div>
        <details className="form-details">
          <summary>{t("context")}</summary>
          <SelectField label={t("answerLanguage")} value={lang}
            onChange={event => setLang(isLanguage(event.target.value) ? event.target.value : "")}>
            <option value="">{t("auto")}</option>
            {Object.entries(languages).map(([code, label]) => <option value={code} key={code}>{label}</option>)}
          </SelectField>
          <div className="fields-grid">
            <Field label={t("currentNode")} value={node} onChange={event => setOverride({ ...override, node: event.target.value })} />
            <Field label={t("targetNode")} value={target} onChange={event => setOverride({ ...override, target: event.target.value })} />
          </div>
          <Field label={t("currentTime")} value={now} type="datetime-local" onChange={event => setOverride({ ...override, now: event.target.value })} />
        </details>
      </fieldset>
    </form>
    <dialog ref={dialog} aria-labelledby="citation-title" onClose={() => setCitation(null)}>
      <div className="dialog-heading">
        <h2 id="citation-title">{t("citation")}</h2>
        <form method="dialog"><button className="secondary" type="submit">{t("close")}</button></form>
      </div>
      {citation && <>
        <p className="muted">{t(citationKind(citation.uri) === "kb" ? "localKnowledge" : "calcRoute")}</p>
        <code className="citation-uri">{citation.uri}</code>
        {citation.value == null ? <p>{t("noCitation")}</p> : <RecordContent value={citation.value} />}
        {citation.status && <p className="muted"><code>{citation.status}</code></p>}
        <RecordContent value={citation.source} />
      </>}
    </dialog>
  </div>;
}
