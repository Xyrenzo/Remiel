import { useEffect, useRef, useState } from "react";
import type { TextKey, Translate } from "../i18n/index.ts";
import type { MobileObdConnection, MobileObdDevice } from "@remiel/contracts/mobile-bridge";
import type { VehicleProfileForm } from "../domain/vehicle-profile.ts";
import type { VehicleFrame, VehicleMode, VehicleSession } from "../domain/vehicle-session.ts";
import { latestReadings } from "../domain/vehicle-session.ts";
import type { MobileServices } from "../services.ts";
import type { VehicleReading } from "../domain/telemetry.ts";
import { DataList, Field, Notice, Panel, SelectField } from "../ui.tsx";
import { VehicleAdviceView } from "./VehicleAdviceView.tsx";

const modes: Record<VehicleMode, TextKey> = { adapter: "vehicleAdapter", replay: "replay", manual: "manual" };
const links: Record<VehicleFrame["link"], TextKey> = {
  idle: "link_idle", connecting: "link_connecting", connected: "link_connected",
  degraded: "link_degraded", disconnected: "link_disconnected",
};

/** Serial-over-GATT layouts that many BLE adapters use. Which one applies depends on the adapter. */
const bleProfiles = [
  { id: "fff0", serviceUuid: "0000fff0-0000-1000-8000-00805f9b34fb", writeUuid: "0000fff2-0000-1000-8000-00805f9b34fb", notifyUuid: "0000fff1-0000-1000-8000-00805f9b34fb" },
  { id: "ffe0", serviceUuid: "0000ffe0-0000-1000-8000-00805f9b34fb", writeUuid: "0000ffe1-0000-1000-8000-00805f9b34fb", notifyUuid: "0000ffe1-0000-1000-8000-00805f9b34fb" },
  { id: "uart", serviceUuid: "6e400001-b5a3-f393-e0a9-e50e24dcca9e", writeUuid: "6e400002-b5a3-f393-e0a9-e50e24dcca9e", notifyUuid: "6e400003-b5a3-f393-e0a9-e50e24dcca9e" },
] as const;

const readingKeys = [
  "fuel_level_pct", "speed_kmh", "rpm", "coolant_c", "fuel_rate_lph", "engine_load_pct", "throttle_pct",
  "maf_gps", "ecu_voltage_v", "adapter_voltage_v",
] as const;
const FRESH_MS = 15_000;

export function Vehicle({ t, services, session, frame, profile, changeProfile, tripRangeKm, nextFuelKm, active, developer }: {
  t: Translate; services: MobileServices; session: VehicleSession; frame: VehicleFrame;
  profile: VehicleProfileForm; changeProfile: (next: VehicleProfileForm) => void;
  tripRangeKm: number | null; nextFuelKm: number | null; active: boolean; developer: boolean;
}) {
  const [devices, setDevices] = useState<{ kind: "spp" | "ble"; list: MobileObdDevice[] } | null>(null);
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState<TextKey | null>(null);
  const [failure, setFailure] = useState("");
  const [fuel, setFuel] = useState("");
  const [ble, setBle] = useState<string>(bleProfiles[0].id);
  const [custom, setCustom] = useState({ serviceUuid: "", writeUuid: "", notifyUuid: "" });
  const [agent, setAgent] = useState<VehicleReading | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const file = useRef<HTMLInputElement>(null);
  const obd = services.obd;

  // Re-evaluates freshness so that silent adapters turn into "no data".
  useEffect(() => {
    if (!active) return;
    setClock(Date.now());
    const timer = window.setInterval(() => setClock(Date.now()), 2_000);
    return () => window.clearInterval(timer);
  }, [active]);

  async function guard(action: () => Promise<void>) {
    setMessage(null);
    setFailure("");
    try {
      await action();
    } catch (error) {
      setFailure(String((error as { message?: unknown } | null)?.message ?? error));
      setMessage("operationFailed");
    }
  }

  async function search(kind: "spp" | "ble") {
    if (!obd || searching) return;
    setSearching(true);
    setDevices(null);
    await guard(async () => {
      if (!await obd.permit("bluetoothConnect") || (kind === "ble" && !await obd.permit("bluetoothScan"))) {
        setMessage("vehiclePermission");
        return;
      }
      const found = kind === "spp" ? await obd.plugin.getBondedDevices() : await obd.plugin.scan({ timeoutMs: 8_000 });
      setDevices({ kind, list: found.devices });
    });
    setSearching(false);
  }

  async function connect(kind: "spp" | "ble", address: string) {
    if (!obd) return;
    await guard(async () => {
      // One owner of the adapter at a time: a running trip with OBD keeps it.
      const summary = await services.readVehicle?.().catch(() => null) ?? null;
      setAgent(summary);
      if (summary) {
        setMessage("vehicleAgentBusy");
        return;
      }
      if (!await obd.permit("bluetoothConnect")) {
        setMessage("vehiclePermission");
        return;
      }
      const selected = bleProfiles.find(entry => entry.id === ble);
      const connection: MobileObdConnection = kind === "spp" ? { kind, address } : {
        kind, address,
        serviceUuid: (selected ?? custom).serviceUuid.trim(),
        writeUuid: (selected ?? custom).writeUuid.trim(),
        notifyUuid: (selected ?? custom).notifyUuid.trim(),
      };
      await session.connect(obd.plugin, connection);
    });
  }

  async function play(text: string) {
    await session.loadReplay(text);
    if (session.frame().error) setMessage("vehicleBadReplay");
  }

  function select(mode: VehicleMode) {
    setMessage(null);
    setFailure("");
    setDevices(null);
    void guard(async () => {
      await session.select(mode);
      if (mode === "replay") await play(await services.sampleRecording());
      if (mode === "manual" && fuel.trim()) await enterFuel(fuel);
    });
  }

  async function enterFuel(value: string) {
    const percent = value.trim() ? Number(value) : null;
    const accepted = await session.setManualFuel(percent !== null && Number.isNaN(percent) ? -1 : percent);
    setMessage(accepted ? null : "vehicleManualInvalid");
  }

  async function openRecording(target: HTMLInputElement) {
    const chosen = target.files?.[0];
    if (!chosen) return;
    await guard(async () => {
      if (chosen.size > 8 * 1024 * 1024) throw new Error("File is too large");
      await play(await chosen.text());
    });
    target.value = "";
  }

  const readings = latestReadings(frame.sample);
  const reference = frame.mode === "replay" ? frame.sample?.atMs ?? 0 : clock;
  const connected = frame.link === "connected" || frame.link === "degraded";

  // The synthetic recording is a developer tool; travellers use the adapter or enter fuel by hand.
  const shownModes = (Object.keys(modes) as VehicleMode[]).filter(mode => mode !== "replay" || developer || frame.mode === "replay");

  return <div className="stack-lg">
    <div className="two-col">
      <div className="stack">
        <Panel title={t("provider")}>
          <div className="segmented" role="group" aria-label={t("provider")}>
            {shownModes.map(mode => <button key={mode} type="button"
              aria-pressed={frame.mode === mode} onClick={() => select(mode)}>{t(modes[mode])}</button>)}
          </div>
          {message && <Notice error>{t(message)}{failure && <> <code>{failure}</code></>}</Notice>}

          {frame.mode === "adapter" && <>
            <Notice>{t("vehicleSafety")}</Notice>
            {!obd && <p className="muted">{t("vehicleAdapterOnlyApp")}</p>}
            {obd && <>
              <p className="ack" data-link={frame.link}>{t(links[frame.link])}</p>
              {frame.error && <p><code>{frame.error}</code></p>}
              {frame.adapter && <p className="muted">{[frame.adapter.banner, frame.adapter.protocol?.name].filter(Boolean).join(" · ")}</p>}
              {connected || frame.link === "connecting"
                ? <button type="button" className="secondary wide" onClick={() => void guard(() => session.disconnect())}>{t("vehicleDisconnect")}</button>
                : <>
                  <div className="action-row">
                    <button type="button" className="secondary" disabled={searching} onClick={() => void search("spp")}>{t("vehiclePaired")}</button>
                    <button type="button" className="secondary" disabled={searching} onClick={() => void search("ble")}>{t("vehicleScan")}</button>
                  </div>
                  {searching && <p className="muted" role="status">{t("vehicleSearching")}</p>}
                  {devices?.kind === "ble" && <>
                    <SelectField label={t("vehicleBleProfile")} value={ble} onChange={event => setBle(event.target.value)}>
                      {bleProfiles.map(entry => <option key={entry.id} value={entry.id}>{entry.id.toUpperCase()}</option>)}
                      <option value="custom">{t("vehicleBleCustom")}</option>
                    </SelectField>
                    {ble === "custom" && (["serviceUuid", "writeUuid", "notifyUuid"] as const).map(key => <Field key={key}
                      label={t(key === "serviceUuid" ? "vehicleServiceUuid" : key === "writeUuid" ? "vehicleWriteUuid" : "vehicleNotifyUuid")}
                      autoCapitalize="off" value={custom[key]} onChange={event => setCustom({ ...custom, [key]: event.target.value })} />)}
                  </>}
                  {devices && (devices.list.length ? <ul className="segments">{devices.list.map(device => <li key={device.address}>
                    <span><strong>{device.name ?? t("vehicleUnnamed")}</strong> <small>{device.address}</small></span>
                    <button type="button" className="secondary" onClick={() => void connect(devices.kind, device.address)}>{t("vehicleConnect")}</button>
                  </li>)}</ul> : <p className="muted">{t("vehicleNoDevices")}</p>)}
                </>}
            </>}
            {agent && <>
              <h3>{t("agentSummary")}</h3>
              <DataList rows={[
                [t("reading_fuel_level_pct"), agent.fuelPercent === null ? t("unknown") : `${agent.fuelPercent} %`],
                [t("reading_coolant_c"), agent.coolantC === null ? t("unknown") : `${agent.coolantC} °C`],
              ]} />
            </>}
          </>}

          {frame.mode === "replay" && <>
            {frame.replay && <p className="muted" data-synthetic={frame.synthetic}>{t(frame.synthetic ? "vehicleSynthetic" : "vehicleRecorded")}</p>}
            {frame.replay && <p className="muted">{t("sample", { position: frame.replay.position, total: frame.replay.total })}</p>}
            {!!frame.replay?.mismatches && <Notice>{t("vehicleMismatch", { count: frame.replay.mismatches })}</Notice>}
            <div className="action-row">
              <button type="button" className="secondary" disabled={!frame.replay} onClick={() => session.nextReplay()}>{t("nextSample")}</button>
              <input ref={file} className="visually-hidden" tabIndex={-1} type="file" accept=".jsonl,.txt,application/json"
                aria-label={t("vehicleLoadReplay")} onChange={event => void openRecording(event.currentTarget)} />
              <button type="button" className="secondary" onClick={() => file.current?.click()}>{t("vehicleLoadReplay")}</button>
            </div>
          </>}

          {frame.mode === "manual" && <Field label={t("fuelPercent")} type="number" min="0" max="100" step="any" inputMode="decimal"
            value={fuel} onChange={event => { setFuel(event.target.value); void guard(() => enterFuel(event.target.value)); }} />}
        </Panel>
        <Panel title={t("vehicleProfile")}>
          <div className="fields-grid">
            <Field label={t("fullRange")} type="number" min="0" step="any" inputMode="decimal"
              placeholder={tripRangeKm === null ? "" : String(tripRangeKm)}
              value={profile.fullRange} onChange={event => changeProfile({ ...profile, fullRange: event.target.value })} />
            <Field label={t("vehicleTank")} type="number" min="0" step="any" inputMode="decimal"
              value={profile.tank} onChange={event => changeProfile({ ...profile, tank: event.target.value })} />
            <Field label={t("vehicleConsumption")} type="number" min="0" step="any" inputMode="decimal"
              value={profile.consumption} onChange={event => changeProfile({ ...profile, consumption: event.target.value })} />
          </div>
        </Panel>
      </div>
      <div className="stack">
        <Panel title={t("vehicleAdviceTitle")}>
          <VehicleAdviceView t={t} frame={frame} profile={profile} tripRangeKm={tripRangeKm} nextFuelKm={nextFuelKm} nowMs={clock} />
        </Panel>
        {frame.mode !== "manual" && frame.sample && <Panel title={t("vehicleReadings")}>
          <DataList rows={readingKeys.flatMap(key => {
            const reading = readings[key];
            if (!reading) return [];
            const stale = reference - reading.ts > FRESH_MS;
            const value = reading.value !== null && !stale ? `${reading.value} ${reading.unit}`
              : t("noData", { reason: t(stale && reading.value !== null ? "null_stale" : `null_${reading.value === null ? reading.reason : "error"}`) });
            return [[t(`reading_${key}`), value] as [string, string]];
          })} />
        </Panel>}
      </div>
    </div>
  </div>;
}
