import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import { createModelManager, STORAGE_MARGIN_BYTES } from "./manager.ts";
import type { ModelState } from "./manager.ts";
import type { CatalogModel } from "./catalog.ts";
import type { DeviceInfo, DownloadState, ImportResult, KeyValue, ModelProgress, ModelStorePort } from "./ports.ts";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const WEIGHTS = "GGUF-test-weights";

const model: CatalogModel = {
  id: "test-model", name: "Test model", tier: "default", path: "llm/test.gguf",
  url: "https://huggingface.co/example/test/resolve/0123456789012345678901234567890123456789/test.gguf",
  repository: "example/test", bytes: WEIGHTS.length, sha256: sha(WEIGHTS), template: "chatml", license: "Apache-2.0",
  licenseUrl: null, notice: null, minRamGb: 6, contextTokens: 4096, stateBytes: 0,
};

const phone: DeviceInfo = {
  totalRamBytes: 7.6e9, availRamBytes: 4e9, lowMemory: false, freeStorageBytes: 20e9, online: true,
  unmetered: true, cpuCores: 8, abis: ["arm64-v8a"], sdk: 35,
};

/** An in-memory phone: the part file holds a string and install really hashes it. */
function fakeStore() {
  const files = new Map<string, string>();
  const parts = new Map<string, string>();
  const verified = new Map<string, string>();
  const jobs = new Map<string, DownloadState>();
  const calls: string[] = [];
  let listener: ((progress: ModelProgress) => void) | undefined;
  const control = {
    files, parts, verified, jobs, calls,
    device: { ...phone },
    importResult: { cancelled: true } as ImportResult,
    progress: (progress: ModelProgress) => listener?.(progress),
    finish(path: string, content: string) {
      parts.set(path, content);
      jobs.set(path, { status: "successful", bytes: content.length, total: content.length });
    },
    holdInstall: null as null | Promise<void>,
    holdStart: null as null | Promise<void>,
  };
  const store: ModelStorePort = {
    deviceInfo: async () => control.device,
    inspect: async ({ path }) => ({
      bytes: files.get(path)?.length ?? -1, partBytes: parts.get(path)?.length ?? -1,
      verifiedSha256: verified.get(path) ?? null, download: jobs.get(path) ?? { status: "none" },
    }),
    async startDownload({ path, url, allowMetered }) {
      calls.push(`start ${path} metered=${allowMetered} ${url}`);
      await control.holdStart;
      parts.delete(path);
      jobs.set(path, { status: "pending", bytes: 0, total: -1 });
    },
    async cancelDownload({ path }) { calls.push(`cancel ${path}`); jobs.delete(path); parts.delete(path); },
    async install({ path, sha256, bytes }) {
      calls.push(`install ${path}`);
      await control.holdInstall;
      const content = parts.get(path);
      if (content === undefined) throw new Error("No downloaded file to verify");
      const actual = content.length === bytes ? sha(content) : null;
      parts.delete(path);
      jobs.delete(path);
      if (actual !== sha256) return { ok: false, actualSha256: actual };
      files.set(path, content);
      verified.set(path, actual);
      return { ok: true, actualSha256: actual };
    },
    async remove({ path }) {
      calls.push(`remove ${path}`);
      for (const map of [files, parts, verified, jobs]) map.delete(path);
    },
    importModel: async () => control.importResult,
    cancelImport: async () => {},
    addListener: async (_event, next) => { listener = next; return { remove() {} }; },
  };
  return { store, control };
}

function memoryStorage(): KeyValue {
  const values = new Map<string, string>();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } };
}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

function setup(storage = memoryStorage(), fake = fakeStore()) {
  let waiting: (() => void)[] = [];
  const manager = createModelManager({
    store: fake.store, catalog: [model], storage,
    sleep: () => new Promise<void>(resolve => waiting.push(resolve)),
  });
  /** Runs one poll of every active download. */
  async function tick() {
    await settle();
    const due = waiting;
    waiting = [];
    for (const resolve of due) resolve();
    await settle();
  }
  const state = (): ModelState => manager.entry(model.id)!.state;
  const seen: string[] = [];
  manager.subscribe(() => {
    const phase = manager.entry(model.id)?.state.phase;
    if (phase && seen.at(-1) !== phase) seen.push(phase);
  });
  return { manager, tick, state, seen, storage, ...fake };
}

describe("model download", () => {
  test("downloads, verifies and installs, reporting progress", async () => {
    const { manager, control, tick, state, seen } = setup();
    await manager.download(model.id);
    assert.deepEqual(control.calls, [`start llm/test.gguf metered=false ${model.url}`]);

    control.jobs.set(model.path, { status: "running", bytes: 5, total: model.bytes });
    await tick();
    assert.deepEqual(state(), { phase: "downloading", done: 5, total: model.bytes, waiting: null });

    control.jobs.set(model.path, { status: "paused", bytes: 5, total: model.bytes, reason: "waiting_network" });
    await tick();
    assert.equal((state() as { waiting: string }).waiting, "waiting_network");

    control.finish(model.path, WEIGHTS);
    await tick();
    assert.deepEqual(state(), { phase: "installed" });
    assert.deepEqual(seen, ["downloading", "verifying", "installed"]);
    assert.equal(control.files.get(model.path), WEIGHTS);
  });

  test("rejects a file with the right size and the wrong SHA-256", async () => {
    const { manager, control, tick, state } = setup();
    await manager.download(model.id);
    control.finish(model.path, "X".repeat(WEIGHTS.length));
    await tick();
    assert.deepEqual(state(), { phase: "absent", error: "hash_mismatch", detail: sha("X".repeat(WEIGHTS.length)) });
    assert.equal(control.files.has(model.path), false);
  });

  test("rejects a truncated file", async () => {
    const { manager, control, tick, state } = setup();
    await manager.download(model.id);
    control.finish(model.path, WEIGHTS.slice(1));
    await tick();
    assert.equal((state() as { error: string }).error, "hash_mismatch");
  });

  test("shows verification progress from the platform", async () => {
    const { manager, control, tick, state } = setup();
    let release!: () => void;
    control.holdInstall = new Promise(resolve => { release = resolve; });
    await manager.download(model.id);
    control.finish(model.path, WEIGHTS);
    await tick();
    control.progress({ phase: "verify", path: model.path, done: 7, total: model.bytes });
    assert.deepEqual(state(), { phase: "verifying", done: 7, total: model.bytes });
    await manager.remove(model.id);
    assert.equal(state().phase, "verifying", "deleting is refused while the file is being hashed");
    release();
    await tick();
    assert.equal(state().phase, "installed");
  });

  test("checks storage, network and Wi-Fi before starting", async () => {
    for (const [change, error] of [
      [{ freeStorageBytes: model.bytes + STORAGE_MARGIN_BYTES - 1 }, "no_space"],
      [{ online: false }, "offline"],
      [{ unmetered: false }, "wifi_required"],
    ] as const) {
      const { manager, control, state } = setup();
      Object.assign(control.device, change);
      await manager.download(model.id);
      assert.equal((state() as { error: string }).error, error);
      assert.deepEqual(control.calls, []);
    }
  });

  test("uses mobile data only after confirmation", async () => {
    const { manager, control, state } = setup();
    control.device.unmetered = false;
    await manager.download(model.id, { allowMetered: true });
    assert.equal(state().phase, "downloading");
    assert.match(control.calls[0]!, /metered=true/);
  });

  test("maps platform failures and removes the failed job", async () => {
    for (const [reason, error] of [["no_space", "no_space"], ["cannot_resume", "cannot_resume"], ["http_or_io_404", "download_failed"]]) {
      const { manager, control, tick, state } = setup();
      await manager.download(model.id);
      control.jobs.set(model.path, { status: "failed", reason });
      await tick();
      assert.equal((state() as { error: string }).error, error);
      assert.equal(control.calls.at(-1), `cancel ${model.path}`);
    }
  });

  test("cancel stops polling and a late poll cannot revive the download", async () => {
    const { manager, control, tick, state } = setup();
    await manager.download(model.id);
    await manager.cancel(model.id);
    control.finish(model.path, WEIGHTS);
    await tick();
    await tick();
    assert.deepEqual(state(), { phase: "absent", error: null, detail: null });
    assert.equal(control.calls.filter(call => call.startsWith("install")).length, 0);
  });

  test("a second request while downloading does nothing", async () => {
    const { manager, control } = setup();
    await manager.download(model.id);
    await manager.download(model.id);
    assert.equal(control.calls.length, 1);
  });

  test("cancels an enqueue in flight before allowing a retry", async () => {
    const { manager, control, state } = setup();
    let release!: () => void;
    control.holdStart = new Promise(resolve => { release = resolve; });
    const downloading = manager.download(model.id);
    await settle();
    const cancelling = manager.cancel(model.id);
    await manager.download(model.id);
    assert.equal(control.calls.length, 1);
    release();
    await Promise.all([downloading, cancelling]);
    assert.equal(control.jobs.has(model.path), false);
    assert.equal(state().phase, "absent");
    await manager.download(model.id);
    assert.equal(control.jobs.get(model.path)?.status, "pending");
  });

  test("a download that disappears is reported", async () => {
    const { manager, control, tick, state } = setup();
    await manager.download(model.id);
    control.jobs.delete(model.path);
    await tick();
    assert.equal((state() as { error: string }).error, "download_failed");
  });
});

describe("state after a restart", () => {
  test("picks up a running download", async () => {
    const { manager, control, tick, state } = setup();
    control.jobs.set(model.path, { status: "running", bytes: 3, total: model.bytes });
    await manager.refresh();
    assert.equal(state().phase, "downloading");
    control.finish(model.path, WEIGHTS);
    await tick();
    assert.equal(state().phase, "installed");
  });

  test("verifies a download that finished while the app was closed, with or without its job record", async () => {
    for (const keepJob of [true, false]) {
      const { manager, control, state } = setup();
      control.finish(model.path, WEIGHTS);
      if (!keepJob) control.jobs.delete(model.path);
      await manager.refresh();
      assert.equal(state().phase, "installed");
    }
  });

  test("recognises installed, side-loaded and damaged files", async () => {
    for (const [content, marker, phase] of [
      [WEIGHTS, sha(WEIGHTS), "installed"],
      [WEIGHTS, null, "installed"],
      [WEIGHTS, "0".repeat(64), "absent"],
      [`${WEIGHTS}!`, null, "absent"],
    ] as const) {
      const { manager, control, state } = setup();
      control.files.set(model.path, content);
      if (marker) control.verified.set(model.path, marker);
      await manager.refresh();
      assert.equal(state().phase, phase);
    }
  });

  test("delete frees the model", async () => {
    const { manager, control, state } = setup();
    control.files.set(model.path, WEIGHTS);
    await manager.refresh();
    await manager.remove(model.id);
    assert.equal(state().phase, "absent");
    assert.equal(control.files.size, 0);
  });
});

describe("import", () => {
  const picked: ImportResult = {
    cancelled: false, path: "llm/imported-gemma-3-1b.gguf", name: "gemma-3-1b.gguf", bytes: 800_000_000, sha256: sha("other"),
  };

  test("registers the file, guesses its prompt format and keeps it after a restart", async () => {
    const first = setup();
    first.control.importResult = picked;
    const id = await first.manager.importFile();
    assert.equal(id, picked.path);
    const entry = first.manager.entry(id!)!;
    assert.equal(entry.state.phase, "installed");
    assert.equal(entry.model.template, "gemma3");
    assert.equal(entry.model.url, null);

    first.manager.setTemplate(id!, "chatml");
    const second = setup(first.storage, { store: first.store, control: first.control });
    assert.equal(second.manager.entry(id!)!.model.template, "chatml");

    await second.manager.remove(id!);
    assert.equal(second.manager.entry(id!), undefined);
    assert.equal(setup(first.storage).manager.entry(id!), undefined);
  });

  test("imports a catalogue file from disk and keeps its metadata after a restart", async () => {
    const first = setup();
    first.control.importResult = { ...picked, bytes: model.bytes, sha256: model.sha256 };
    first.control.files.set(picked.path, WEIGHTS);
    first.control.verified.set(picked.path, model.sha256);
    assert.equal(await first.manager.importFile(), picked.path);
    const second = setup(first.storage, first);
    await second.manager.refresh();
    assert.equal(second.manager.entry(picked.path)?.state.phase, "installed");
    const imported = second.manager.entry(picked.path)?.model;
    assert.equal(imported?.template, model.template);
    assert.equal(imported?.license, model.license);
    assert.equal(imported?.contextTokens, model.contextTokens);
    assert.equal(await second.manager.importFile(), picked.path);
    assert.equal(second.manager.snapshot().entries.length, 2);
    assert.equal(first.control.files.get(picked.path), WEIGHTS);
  });

  test("uses an installed catalogue copy when the imported bytes match", async () => {
    const { manager, control } = setup();
    control.files.set(model.path, WEIGHTS);
    await manager.refresh();
    control.importResult = { ...picked, bytes: model.bytes, sha256: model.sha256 };
    assert.equal(await manager.importFile(), model.id);
    assert.equal(manager.snapshot().entries.length, 1);
    assert.equal(manager.snapshot().imported.error, null);
    assert.equal(control.calls.at(-1), `remove ${picked.path}`);
  });

  test("cancelling the picker changes nothing", async () => {
    const { manager } = setup();
    assert.equal(await manager.importFile(), null);
    assert.deepEqual(manager.snapshot().imported, { active: false, done: 0, total: -1, error: null });
  });
});
