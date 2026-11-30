// Download, verification, import and deletion of chat models.
//
// absent -> downloading -> verifying -> installed
//   ^          |               |            |
//   +-- cancel / failure / hash mismatch / delete
//
// The platform does the byte transfer and the hashing; this module owns the states and the checks.
import { HYBRID_STATE_BYTES } from "./catalog.ts";
import { isTemplateName, guessTemplate } from "./templates.ts";
import type { TemplateName } from "./templates.ts";
import type { CatalogModel } from "./catalog.ts";
import type { DeviceInfo, DownloadPause, FileState, KeyValue, ModelStorePort } from "./ports.ts";

export const STORAGE_MARGIN_BYTES = 500 * 1024 * 1024;
const IMPORTS_KEY = "remiel.llm.imports";

export type ModelError =
  | "no_space" | "offline" | "wifi_required" | "download_failed" | "cannot_resume"
  | "hash_mismatch" | "corrupt" | "io";

export type ModelState =
  | { phase: "absent"; error: ModelError | null; detail: string | null }
  | { phase: "downloading"; done: number; total: number; waiting: DownloadPause | null }
  | { phase: "verifying"; done: number; total: number }
  | { phase: "installed" };

export interface ModelEntry {
  model: CatalogModel;
  state: ModelState;
}

export interface ImportState {
  active: boolean;
  done: number;
  total: number;
  error: string | null;
}

export interface ManagerSnapshot {
  entries: readonly ModelEntry[];
  imported: ImportState;
}

export interface ManagerOptions {
  store: ModelStorePort;
  catalog: readonly CatalogModel[];
  storage: KeyValue;
  /** Resolves after the delay; injected so tests control the poll loop. */
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
}

const absent = (error: ModelError | null = null, detail: string | null = null): ModelState =>
  ({ phase: "absent", error, detail });

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

const isPause = (value: unknown): value is DownloadPause =>
  value === "waiting_wifi" || value === "waiting_network" || value === "waiting_retry" || value === "paused";

/** A model the user brought as a file. Nothing is known about it beyond the file itself. */
export function importedModel(file: { path: string; name: string; bytes: number; sha256: string; template: TemplateName }): CatalogModel {
  return {
    id: file.path, name: file.name, tier: "imported", path: file.path, url: null, repository: null,
    bytes: file.bytes, sha256: file.sha256, template: file.template, license: null, licenseUrl: null, notice: null,
    minRamGb: Math.ceil((file.bytes / 1e9 + 2.5)), contextTokens: 2048,
    stateBytes: /qwen[-_]?3[._-]?5/i.test(file.name) ? HYBRID_STATE_BYTES : 0,
  };
}

export function createModelManager({ store, catalog, storage, sleep, pollMs = 1_000 }: ManagerOptions) {
  const wait = sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const models = new Map<string, CatalogModel>();
  const states = new Map<string, ModelState>();
  const starting = new Map<string, Promise<void>>();
  const diskActions = new Set<string>();
  /** Bumped whenever a model's job is replaced, so a stale poll loop or verification cannot write. */
  const generations = new Map<string, number>();
  const listeners = new Set<() => void>();
  let importState: ImportState = { active: false, done: 0, total: -1, error: null };
  let disposed = false;
  let snapshot: ManagerSnapshot = { entries: [], imported: importState };

  for (const model of [...catalog, ...readImports()]) add(model, false);
  publish();

  const progressHandle = store.addListener("modelProgress", progress => {
    if (progress.phase === "import") {
      if (importState.active) setImport({ ...importState, done: progress.done, total: progress.total });
      return;
    }
    for (const model of models.values()) {
      if (model.path === progress.path && states.get(model.id)?.phase === "verifying") {
        set(model.id, { phase: "verifying", done: progress.done, total: progress.total });
      }
    }
  });
  progressHandle.catch(() => {});

  function add(model: CatalogModel, notify = true) {
    models.set(model.id, model);
    if (!states.has(model.id)) states.set(model.id, absent());
    if (notify) publish();
  }

  function publish() {
    snapshot = {
      entries: [...models.values()].map(model => ({ model, state: states.get(model.id) ?? absent() })),
      imported: importState,
    };
    for (const listener of listeners) listener();
  }

  function set(id: string, state: ModelState) {
    if (!models.has(id)) return;
    states.set(id, state);
    publish();
  }

  function setImport(next: ImportState) {
    importState = next;
    publish();
  }

  function renew(id: string): number {
    const next = (generations.get(id) ?? 0) + 1;
    generations.set(id, next);
    return next;
  }

  const current = (id: string, generation: number) => !disposed && generations.get(id) === generation;

  function require(id: string): CatalogModel {
    const model = models.get(id);
    if (!model) throw new Error(`Unknown model ${id}`);
    return model;
  }

  function restoreImport(file: Parameters<typeof importedModel>[0]): CatalogModel {
    const known = catalog.find(model => model.sha256 === file.sha256 && model.bytes === file.bytes);
    const imported = importedModel(file);
    return known ? { ...imported, name: known.name, minRamGb: known.minRamGb, stateBytes: known.stateBytes,
      contextTokens: known.contextTokens, license: known.license, licenseUrl: known.licenseUrl, notice: known.notice } : imported;
  }

  function readImports(): CatalogModel[] {
    try {
      const rows = JSON.parse(storage.getItem(IMPORTS_KEY) ?? "[]") as unknown;
      if (!Array.isArray(rows)) return [];
      return rows.flatMap((row: Record<string, unknown>) =>
        typeof row?.path === "string" && typeof row.name === "string" && typeof row.bytes === "number" &&
        typeof row.sha256 === "string" && isTemplateName(row.template)
          ? [restoreImport({ path: row.path, name: row.name, bytes: row.bytes, sha256: row.sha256, template: row.template })]
          : []);
    } catch {
      return [];
    }
  }

  function writeImports() {
    const rows = [...models.values()].filter(model => model.tier === "imported")
      .map(({ path, name, bytes, sha256, template }) => ({ path, name, bytes, sha256, template }));
    try {
      storage.setItem(IMPORTS_KEY, JSON.stringify(rows));
    } catch {
      // The files stay on disk; they can be imported again.
    }
  }

  async function verify(model: CatalogModel, generation: number) {
    set(model.id, { phase: "verifying", done: 0, total: model.bytes });
    try {
      const result = await store.install({ path: model.path, sha256: model.sha256, bytes: model.bytes });
      if (!current(model.id, generation)) return;
      set(model.id, result.ok ? { phase: "installed" } : absent("hash_mismatch", result.actualSha256));
    } catch (error) {
      if (current(model.id, generation)) set(model.id, absent("io", message(error)));
    }
  }

  /** Applies one reading of the download job. Returns true while it has to be polled again. */
  async function advance(model: CatalogModel, file: FileState, generation: number): Promise<boolean> {
    const { download } = file;
    if (download.status === "pending" || download.status === "running" || download.status === "paused") {
      const waiting = download.status === "paused" ? (isPause(download.reason) ? download.reason : "paused") : null;
      set(model.id, {
        phase: "downloading", done: Math.max(0, download.bytes ?? 0),
        total: download.total && download.total > 0 ? download.total : model.bytes, waiting,
      });
      return true;
    }
    // A finished download whose job record is gone is still a finished download.
    if (download.status === "successful" || (download.status === "none" && file.partBytes === model.bytes)) {
      await verify(model, generation);
      return false;
    }
    if (download.status === "failed") {
      await store.cancelDownload({ path: model.path }).catch(() => {});
      if (current(model.id, generation)) {
        set(model.id, absent(download.reason === "no_space" ? "no_space" :
          download.reason === "cannot_resume" ? "cannot_resume" : "download_failed", download.reason ?? null));
      }
      return false;
    }
    set(model.id, absent("download_failed", "The download was removed"));
    return false;
  }

  async function follow(model: CatalogModel, generation: number) {
    let failures = 0;
    while (current(model.id, generation)) {
      await wait(pollMs);
      if (!current(model.id, generation)) return;
      try {
        const file = await store.inspect({ path: model.path });
        if (!current(model.id, generation)) return;
        failures = 0;
        if (!await advance(model, file, generation)) return;
      } catch (error) {
        if (++failures >= 5) {
          if (current(model.id, generation)) set(model.id, absent("io", message(error)));
          return;
        }
      }
    }
  }

  /** Re-reads the disk: after a restart a download may still run or may have finished. */
  async function refreshOne(model: CatalogModel) {
    const phase = states.get(model.id)?.phase;
    if (phase === "downloading" || phase === "verifying" || diskActions.has(model.id)) return;
    const generation = renew(model.id);
    let file: FileState;
    try {
      file = await store.inspect({ path: model.path });
    } catch (error) {
      if (current(model.id, generation)) set(model.id, absent("io", message(error)));
      return;
    }
    if (!current(model.id, generation)) return;
    if (file.bytes >= 0) {
      // A file without a record (copied with adb) is hashed by the runtime before it is loaded.
      const intact = file.bytes === model.bytes &&
        (file.verifiedSha256 === null || file.verifiedSha256 === model.sha256);
      set(model.id, intact ? { phase: "installed" } : absent("corrupt", null));
    } else if (file.download.status !== "none" || file.partBytes === model.bytes) {
      if (await advance(model, file, generation)) void follow(model, generation);
    } else {
      const previous = states.get(model.id);
      set(model.id, previous?.phase === "absent" ? previous : absent());
    }
  }

  return {
    snapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    entry: (id: string) => snapshot.entries.find(item => item.model.id === id),
    deviceInfo: () => store.deviceInfo(),

    async refresh() {
      await Promise.all([...models.values()].map(refreshOne));
    },

    async download(id: string, { allowMetered = false }: { allowMetered?: boolean } = {}) {
      const model = require(id);
      if (!model.url) throw new Error("This model has no download source");
      const phase = states.get(id)!.phase;
      if (phase !== "absent" || diskActions.has(id)) return;
      const generation = renew(id);
      set(id, { phase: "downloading", done: 0, total: model.bytes, waiting: null });
      try {
        const device: DeviceInfo = await store.deviceInfo();
        if (!current(id, generation)) return;
        if (device.freeStorageBytes < model.bytes + STORAGE_MARGIN_BYTES) {
          set(id, absent("no_space", String(model.bytes + STORAGE_MARGIN_BYTES)));
          return;
        }
        if (!device.online) { set(id, absent("offline")); return; }
        if (!device.unmetered && !allowMetered) { set(id, absent("wifi_required")); return; }
        const start = store.startDownload({ path: model.path, url: model.url, title: model.name, allowMetered });
        starting.set(id, start);
        try { await start; } finally { starting.delete(id); }
      } catch (error) {
        if (current(id, generation)) set(id, absent("download_failed", message(error)));
        return;
      }
      if (current(id, generation)) void follow(model, generation);
    },

    async cancel(id: string) {
      const model = require(id);
      if (states.get(id)?.phase !== "downloading" || diskActions.has(id)) return;
      diskActions.add(id);
      renew(id);
      try {
        // A cancel requested during enqueue must remove the job once it actually exists.
        await starting.get(id)?.catch(() => {});
        await store.cancelDownload({ path: model.path });
        set(id, absent());
      } catch (error) {
        set(id, absent("io", message(error)));
      } finally {
        diskActions.delete(id);
      }
    },

    async remove(id: string) {
      const model = require(id);
      const phase = states.get(id)?.phase;
      if (phase === "verifying" || phase === "downloading" || diskActions.has(id)) return;
      diskActions.add(id);
      renew(id);
      try { await store.remove({ path: model.path }); } finally { diskActions.delete(id); }
      if (model.tier === "imported") {
        models.delete(id);
        states.delete(id);
        writeImports();
        publish();
      } else set(id, absent());
    },

    /** Opens the system file picker and copies the chosen .gguf into app storage. */
    async importFile(): Promise<string | null> {
      if (importState.active) return null;
      setImport({ active: true, done: 0, total: -1, error: null });
      try {
        const result = await store.importModel();
        if (result.cancelled) {
          setImport({ active: false, done: 0, total: -1, error: null });
          return null;
        }
        const existing = [...models.values()].find(model => model.sha256 === result.sha256 &&
          model.bytes === result.bytes && states.get(model.id)?.phase === "installed" && !diskActions.has(model.id));
        if (existing) {
          if (existing.path !== result.path) await store.remove({ path: result.path });
          setImport({ active: false, done: 0, total: -1, error: null });
          return existing.id;
        }
        const known = catalog.find(model => model.sha256 === result.sha256 && model.bytes === result.bytes);
        const model = restoreImport({ ...result, template: known?.template ?? guessTemplate(result.name) });
        add(model, false);
        states.set(model.id, { phase: "installed" });
        writeImports();
        setImport({ active: false, done: 0, total: -1, error: null });
        return model.id;
      } catch (error) {
        setImport({ active: false, done: 0, total: -1, error: message(error) });
        return null;
      }
    },

    cancelImport: () => store.cancelImport(),

    setTemplate(id: string, template: TemplateName) {
      const model = require(id);
      if (model.tier !== "imported") return;
      models.set(id, { ...model, template });
      writeImports();
      publish();
    },

    dispose() {
      disposed = true;
      listeners.clear();
      void progressHandle.then(handle => handle.remove()).catch(() => {});
    },
  };
}

export type ModelManager = ReturnType<typeof createModelManager>;
