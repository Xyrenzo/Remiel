import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { CheckCircle2, ChevronRight, Clock, Server, ShieldCheck, Siren } from "lucide-react";
import type { TextKey, Translate } from "../i18n/index.ts";
import { PspRefusal } from "../domain/psp-provider.ts";
import { hashTestPin, simulateCheckIn } from "../domain/check-in.ts";
import type { CheckInState, SimulatorEvent } from "../domain/check-in.ts";
import { formatTripTime, localToTripTime } from "../domain/trip.ts";
import type { Assessment, TripInput } from "../domain/trip.ts";
import type { CheckInProvider } from "../services.ts";
import type { AgentRuntimeChoice } from "../bridge.ts";
import { DataList, EmptyState, Field, Icon, Notice, SectionTitle, SelectField } from "../ui.tsx";

const refusals: Record<string, TextKey> = {
  invalid_pin: "incorrectPin", deadline_in_past: "pspPast", extension_limit: "pspLimit", recovery_required: "pspRecoveryFirst",
};

const labels = {
  draft: "psp_draft", pending: "psp_pending", armed: "psp_armed",
  alert: "psp_alert", recovery: "psp_recovery", safe: "psp_safe",
} as const;

/** Arrival + 2 h, or now + 3 h without a plan; the traveller edits it. */
function suggestedDeadline(result: Assessment | null): string {
  const arrival = result?.arrival ? Date.parse(result.arrival) : NaN;
  const base = Number.isFinite(arrival) ? arrival + 2 * 3_600_000 : Date.now() + 3 * 3_600_000;
  return new Date(Math.ceil(base / 900_000) * 900_000 + 5 * 3_600_000).toISOString().slice(0, 16);
}

export function TripScreen({ t, trip, result, state, update, provider, simulator, serverSet, routeEdgeIds, syntheticRoute,
  agentRuntime, openSettings, openSos, openPlan, extra }: {
  t: Translate; trip: TripInput | null; result: Assessment | null; state: CheckInState; update: (state: CheckInState) => void;
  provider?: CheckInProvider; simulator: boolean; serverSet: boolean; routeEdgeIds?: string[]; syntheticRoute?: boolean;
  agentRuntime?: AgentRuntimeChoice; openSettings: () => void; openSos: () => void; openPlan: () => void;
  /** Cards below the check-in (signal log). */
  extra?: ReactNode;
}) {
  const [deadline, setDeadline] = useState<string>();
  const [extension, setExtension] = useState("");
  const [contact, setContact] = useState("");
  const [grace, setGrace] = useState("60");
  const [pin, setPin] = useState("");
  const [safetyPin, setSafetyPin] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [runtime, setRuntime] = useState(() => agentRuntime?.get() ?? "quickjs");
  const [message, setMessage] = useState<TextKey | null>(null);
  const [detail, setDetail] = useState("");
  const secret = useRef<{ salt: string; hash: string } | null>(null);
  const updating = useRef(false);
  const usable = Boolean(provider) || simulator;

  useEffect(() => {
    if (!provider) return;
    let alive = true;
    const refresh = () => {
      if (updating.current) return;
      void provider.getState().then(next => {
        if (alive && !updating.current) update(next);
      }).catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 5_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [provider, update]);

  function dispatch(event: SimulatorEvent) {
    update(simulateCheckIn(state, event));
  }

  async function perform(action: () => Promise<void>) {
    if (updating.current) return;
    updating.current = true;
    setMessage(null);
    setDetail("");
    setBusy(true);
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof PspRefusal ? refusals[error.code] ?? "pspRefused" : "pspUnreachable");
      setDetail(error instanceof Error && !(error instanceof PspRefusal) ? error.message : "");
      if (provider) await provider.getState().then(update).catch(() => {});
    } finally {
      updating.current = false;
      setBusy(false);
    }
  }

  function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const when = localToTripTime(deadline ?? suggestedDeadline(result));
    const graceMin = Number(grace);
    if (!trip) return setMessage("tripNeedsPlan");
    if (!when || !consent || !contact.trim() || !/^\d{4,8}$/.test(pin)
        || !Number.isInteger(graceMin) || graceMin < 45 || graceMin > 60) {
      setMessage("operationFailed");
      return;
    }
    void perform(async () => {
      if (provider) {
        update(await provider.register({
          trip, deadline: when, graceMin, testContact: contact.trim(), pin, routeEdgeIds, syntheticRoute,
        }));
      } else {
        const salt = crypto.randomUUID();
        secret.current = { salt, hash: await hashTestPin(pin, salt) };
        dispatch({ type: "register", deadline: when, graceMin });
      }
      setPin("");
    });
  }

  function requestExtension(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const requested = localToTripTime(extension);
    if (!requested) {
      setMessage("operationFailed");
      return;
    }
    void perform(async () => {
      if (provider) update(await provider.requestChange(requested));
      else dispatch({ type: "request-change", deadline: requested });
      setExtension("");
    });
  }

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void perform(async () => {
      if (provider) update(await provider.confirm(safetyPin));
      else if (secret.current && await hashTestPin(safetyPin, secret.current.salt) === secret.current.hash) {
        dispatch({ type: "pin-verified" });
        secret.current = null;
      } else {
        setMessage("incorrectPin");
      }
      setSafetyPin("");
    });
  }

  const alert = state.phase === "alert" || state.phase === "recovery";
  const hm = (value: string | null) => formatTripTime(value).slice(11) || t("unknown");

  return <div className="stack-lg">
    <button type="button" className="sos-card" onClick={openSos}>
      <span className="sos-icon" aria-hidden="true">SOS</span>
      <span><strong>{t("sosCardTitle")}</strong><small>{t("sosCardDetail")}</small></span>
      <Icon icon={ChevronRight} />
    </button>

    <section className="trip-hero" data-phase={state.phase} aria-live="polite">
      <div className="row"><Icon icon={state.phase === "safe" ? CheckCircle2 : alert ? Siren : ShieldCheck} /><h2>{t(labels[state.phase])}</h2></div>
      {state.phase === "draft" && <p>{t("tripDraftDetail")}</p>}
      {state.confirmedAt && state.phase !== "draft" && state.phase !== "safe" && <>
        <span>{t("backBy")}</span>
        <span className="big-time">{hm(state.confirmedAt)}</span>
        <span>{t("alertAtLine", { time: hm(state.alertAt), grace: state.graceMin })}</span>
      </>}
      {state.pendingAt && <span>{t("noAck")}</span>}
      {simulator && <span className="small">{t("simulatorInApp")}</span>}
    </section>
    <p className="muted">{t("pspBoundary")}</p>
    {message && <Notice error>{t(message)}{detail && <> <code>{detail}</code></>}</Notice>}

    {!usable && <EmptyState icon={Server} title={t("pspServerNeeded")}>
      <p>{t(serverSet ? "pspServerInvalid" : "pspServerNeededDetail")}</p>
      <button type="button" className="primary" onClick={openSettings}>{t("openSettings")}</button>
    </EmptyState>}

    {usable && !trip && state.phase === "draft" && <EmptyState icon={Clock} title={t("tripNeedsPlan")}>
      <button type="button" className="primary" onClick={openPlan}>{t("plannerTitle")}</button>
    </EmptyState>}

    {usable && trip && state.phase === "draft" && <section className="card">
      <SectionTitle>{t("register")}</SectionTitle>
      {!result && <Notice warn>{t("tripNotAssessed")}</Notice>}
      <form onSubmit={register}><fieldset disabled={busy}>
        <Field label={t("returnTime")} required type="datetime-local" value={deadline ?? suggestedDeadline(result)}
          onChange={event => setDeadline(event.target.value)} hint={t("returnTimeHint")} />
        <Field label={t("grace")} required type="number" min="45" max="60" step="1" value={grace} onChange={event => setGrace(event.target.value)} />
        <Field label={t("testContact")} required maxLength={60} value={contact} onChange={event => setContact(event.target.value)} hint={t("testContactHint")} />
        <Field label={t("pin")} hint={t("pinHint")} type="password" inputMode="numeric" autoComplete="new-password"
          required minLength={4} maxLength={8} pattern="[0-9]{4,8}" value={pin} onChange={event => setPin(event.target.value)} />
        <label className="check-field">
          <input type="checkbox" required checked={consent} onChange={event => setConsent(event.target.checked)} />
          <span>{t("pspConsent")}</span>
        </label>
        {agentRuntime && <SelectField label={t("agentRuntime")} value={runtime} onChange={event => {
          const next = event.target.value === "webview" ? "webview" : "quickjs";
          agentRuntime.set(next);
          setRuntime(next);
        }}>
          <option value="quickjs">{t("runtimeQuickjs")}</option>
          <option value="webview">{t("runtimeWebview")}</option>
        </SelectField>}
        <button className="primary btn-lg wide" type="submit">{t("register")}</button>
      </fieldset></form>
    </section>}

    {state.phase !== "draft" && <section className="card">
      <DataList rows={[
        [t("grace"), t("minutes", { value: state.graceMin })],
        [t("ackDeadline"), formatTripTime(state.confirmedAt) || t("unknown")],
        [t("alertTime"), formatTripTime(state.alertAt) || t("unknown")],
        ...(state.pendingAt ? [[t("pendingDeadline"), formatTripTime(state.pendingAt)] as [string, string]] : []),
      ]} />
      {!state.pendingAt && state.confirmedAt && <p className="ack">{t("serverAck")}</p>}
    </section>}

    {state.phase === "armed" && <section className="card">
      <SectionTitle>{t("changeTime")}</SectionTitle>
      <form onSubmit={requestExtension}><fieldset disabled={busy || Boolean(state.pendingAt)}>
        <Field label={t("pendingDeadline")} required type="datetime-local" value={extension} onChange={event => setExtension(event.target.value)} />
        <button className="secondary wide" type="submit">{t("changeTime")}</button>
      </fieldset></form>
      {(!provider || provider.arrived) && <button type="button" className="primary wide" style={{ marginTop: 12 }} disabled={busy}
        onClick={() => void perform(async () => {
          if (provider) update(await provider.arrived!());
          else dispatch({ type: "arrived" });
        })}>{t("arrivedSafe")}</button>}
    </section>}

    {alert && <section className="card alert-panel">
      <SectionTitle>{t("confirmSafe")}</SectionTitle>
      <Notice error>{t("predictionNote")}</Notice>
      <form onSubmit={confirm}><fieldset disabled={busy}>
        <Field label={t("pin")} type="password" inputMode="numeric" autoComplete="off"
          required minLength={4} maxLength={8} pattern="[0-9]{4,8}" value={safetyPin} onChange={event => setSafetyPin(event.target.value)} />
        <button className="primary wide" type="submit">{t("confirmSafe")}</button>
      </fieldset></form>
    </section>}

    {simulator && state.phase !== "draft" && state.phase !== "safe" && <section className="card">
      <SectionTitle>{t("simulatorControl")} <span className="dev-badge">DEV</span></SectionTitle>
      <div className="action-row">
        {state.pendingAt && <button type="button" className="secondary" onClick={() => dispatch({ type: "server-ack" })}>{t("simulatorAck")}</button>}
        {state.phase === "armed" && <button type="button" className="secondary" onClick={() => dispatch({ type: "alert" })}>{t("simulatorAlert")}</button>}
        {state.phase === "alert" && <button type="button" className="secondary" onClick={() => dispatch({ type: "restore-contact" })}>{t("simulatorRecovery")}</button>}
      </div>
    </section>}
    {extra}
  </div>;
}
