// The packaged real data: the committed Mangystau graph and knowledge base drive assess and ask with the
// CLI's bytes, and the assessed route reaches the PSP simulator as a real (not synthetic) plan.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { fetchPspTransport, PspClient } from "@remiel/predict/psp-client";
import type { AgentOutboxItem, AgentState } from "@remiel/contracts/psp-agent";
import { loadGraphReachability } from "../../../psp-server/src/graph-reachability.ts";
import { createPspServer } from "../../../psp-server/src/http.ts";
import { PspService } from "../../../psp-server/src/service.ts";
import { createAgentCheckIn } from "../domain/agent-checkin.ts";
import type { TripAgentPort } from "../domain/agent-checkin.ts";
import { askOffline, initialContext } from "../domain/assistant.ts";
import type { Question } from "../domain/assistant.ts";
import { readBundledGraph } from "../domain/bundled-graph.ts";
import { assessInput, loadRegion } from "../domain/engine.ts";
import type { Region } from "../domain/engine.ts";
import { placeChoices, regionExampleTrip, withEndpoint } from "../domain/places.ts";
import { newRegistration } from "../domain/psp-provider.ts";
import type { SimulatorTransport } from "../domain/psp-provider.ts";
import type { Assessment, TripInput } from "../domain/trip.ts";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const graphPath = join(root, "data", "geo", "roads.geojson.gz");
const read = (...parts: string[]) => readFileSync(join(root, ...parts), "utf8");
const manifest = JSON.parse(read("data", "manifests", "geo.json"));

let region: Region;
let trip: TripInput;
let assessed: Assessment;

before(async () => {
  const bytes = readFileSync(graphPath);
  const graph = await readBundledGraph("https://localhost/data/mangystau-roads.gzbin",
    (async () => new Response(new Uint8Array(bytes))) as typeof fetch);
  assert.equal(createHash("sha256").update(graph).digest("hex"), manifest.graph.sha256);
  region = loadRegion(graph, read("data", "mitigations.csv"), "bundled", {
    placesJsonl: read("data", "kb", "places.jsonl"), competition: JSON.parse(read("config", "competition.json")),
    dataDate: manifest.data_date,
    navigation: {
      applyTurnRestrictions: JSON.parse(read("config", "navigation.json")).applyTurnRestrictions === true,
      turnRestrictions: JSON.parse(read("data", "geo", "turn_restrictions.json")),
    },
  });
  trip = regionExampleTrip(region, Date.parse("2026-11-29T12:00:00+05:00"))!;
  assessed = assessInput(trip, region);
});

function cli(args: string[], files: Record<string, string>): string {
  const directory = mkdtempSync(join(tmpdir(), "remiel-real-"));
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
    const out = join(directory, "out.jsonl");
    const run = spawnSync(process.execPath, [
      join(root, "apps", "cli", "src", "main.ts"), ...args.map(value => value in files ? join(directory, value) : value),
      "--graph", graphPath, "--out", out,
    ], { cwd: root, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    return readFileSync(out, "utf8");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("regional graph: size, date, places on graph nodes and the example route", () => {
  assert.equal(region.graph.edges.length, manifest.graph.directed_edges);
  assert.equal(region.dataDate, manifest.data_date);
  assert.ok(region.navigation, "turn restrictions apply to alternative routes on the packaged graph");
  const places = placeChoices(region, "ru");
  assert.ok(places.length > 200, `places on the graph: ${places.length}`);
  assert.ok(places.every(place => region.graph.nodes.has(place.node)));
  assert.equal(trip.days[0]!.start_at, "2026-11-30T08:00:00+05:00");
  assert.equal(withEndpoint("a, b, c", "to", "z"), "a, b, z");
  assert.equal(withEndpoint("", "from", "z"), "z");
  assert.equal(assessed.region, "bundled");
  assert.notEqual(assessed.level, "insufficient_data", assessed.missingFields.join());
  assert.ok(assessed.distanceKm! > 200 && assessed.distanceKm! < 400, String(assessed.distanceKm));
  assert.ok(assessed.nextFuelKm! > 0 && assessed.nextFuelKm! <= assessed.distanceKm! + 0.1);
  assert.equal(assessed.routeSearch, false, "route search waits for the user on a large graph");
  assert.ok(assessed.segments.every(segment => segment.geometry?.length));
});

test("regional graph: the app's assess line equals `safetrip assess`", () => {
  assert.equal(assessed.recordJsonl, cli(["assess", "--trips", "trips.jsonl"], { "trips.jsonl": JSON.stringify(trip) + "\n" }));
});

test("regional graph and knowledge base: the app's answers equal `safetrip ask`", async () => {
  const context = initialContext(trip);
  const questions: Question[] = [
    { qid: "R-1", lang: "en", question: "Will I arrive before sunset?", context },
    { qid: "R-2", lang: "ru", question: "Какие правила посещения мечети Бекет-Ата?", context },
    { qid: "R-3", lang: "en", question: "What is the Wi-Fi password at the guest house?", context },
    { qid: "R-4", lang: "en", question: "What is Bozzhyra?", context },
  ];
  const answers = [];
  for (const question of questions) {
    const answer = await askOffline(question, trip, region);
    assert.equal(answer.recordJsonl, cli(["ask", "--questions", "q.jsonl", "--trips", "trips.jsonl", "--no-dense"], {
      "q.jsonl": JSON.stringify(question) + "\n", "trips.jsonl": JSON.stringify(trip) + "\n",
    }), question.qid);
    answers.push(answer);
  }
  assert.equal(answers[0]!.abstained, false);
  // The mosque rules published by muftyat.kz are cited as `#rules` (general, not site-specific: the text says so),
  // and the site customs from a media article as `#etiquette`, labelled as not official.
  assert.ok(answers[1]!.citations.some(citation => citation.uri === "kb:place:beket-ata#rules"),
    "the rules come from the place's `rules` field (ТЗ §4.8)");
  assert.ok(answers[1]!.citations.some(citation => citation.uri === "kb:place:beket-ata#etiquette"),
    "site customs come from a cited KB field");
  assert.match(answers[1]!.recordJsonl, /общие правила для всех мечетей/, "the answer says the rules are general ones");
  assert.equal(answers[2]!.abstained, true);
  assert.ok(answers[3]!.citations.some(citation => citation.uri === "kb:place:bozzhyra#description" && citation.value),
    "a knowledge-base record can be opened");
});

test("check-in sends the assessed route as a real plan; the simulator derives its zone from the same graph", async () => {
  const directory = mkdtempSync(join(tmpdir(), "remiel-real-psp-"));
  let now = Date.parse("2026-11-30T08:00:00+05:00");
  const service = new PspService({
    dbPath: join(directory, "psp.sqlite"), secret: randomBytes(32).toString("hex"),
    operatorToken: randomBytes(32).toString("hex"), now: () => now, reachable: loadGraphReachability(graphPath).reachability,
    defaultGraceSeconds: 3_600, completedRetentionSeconds: 7 * 86_400, alertRetentionSeconds: 30 * 86_400,
  });
  const server = createPspServer(service, 10);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const transport: SimulatorTransport = async request => {
    const response = await fetch(request.url, {
      method: request.method, headers: request.headers, body: request.body ? JSON.stringify(request.body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  try {
    const edges = assessed.segments.flatMap(segment => segment.edgeIds);
    assert.ok(edges.length > 100, "the whole route is sent, not its first hundred edges");
    const { request } = await newRegistration(origin, transport, {
      trip, deadline: "2026-11-30T15:00:00+05:00", graceMin: 60, testContact: "family", pin: "4821",
      routeEdgeIds: edges, syntheticRoute: false,
    }, now);
    assert.equal(request.plan.synthetic, false);
    assert.deepEqual(request.plan.edge_ids, edges);
    const headers = { "content-type": "application/json" };
    const registered = await transport({ method: "POST", url: `${origin}/trips`, headers, body: request });
    assert.equal(registered.status, 201, JSON.stringify(registered.body));
    const token = (registered.body as { token: string }).token;
    const auth = { ...headers, authorization: `Bearer ${token}` };
    const [lon, lat] = region.graph.nodes.get((trip.days[0]!.nodes as string[])[0]!)!.coordinates!;
    now += 600_000;
    const ping = await transport({
      method: "POST", url: `${origin}/trips/${request.trip_id}/pings`, headers: auth,
      body: { trip_id: request.trip_id, pings: [{ seq: 1, device_time_ms: now, fix: { lat, lon, accuracy_m: 20 } }] },
    });
    assert.equal(ping.status, 200, JSON.stringify(ping.body));
    now = Date.parse("2026-11-30T16:05:00+05:00");
    await new Promise(resolve => setTimeout(resolve, 100));
    const view = (await transport({ method: "GET", url: `${origin}/trips/${request.trip_id}`, headers: auth })).body as {
      state: string;
      predicted_zone: { method: string; synthetic: boolean; status: string; intervals: { on_planned_route: boolean }[] } | null;
      zone_unavailable: string | null;
    };
    assert.equal(view.state, "ALERT_ACTIVE");
    assert.ok(view.predicted_zone, String(view.zone_unavailable));
    assert.equal(view.predicted_zone!.method, "time_bounded_dijkstra");
    assert.equal(view.predicted_zone!.synthetic, false);
    assert.equal(view.predicted_zone!.status, "inferred");
    assert.ok(view.predicted_zone!.intervals.some(interval => interval.on_planned_route));
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the TripAgent check-in carries the whole assessed route as a real plan", async () => {
  const directory = mkdtempSync(join(tmpdir(), "remiel-real-agent-"));
  const service = new PspService({
    dbPath: join(directory, "psp.sqlite"), secret: randomBytes(32).toString("hex"),
    operatorToken: randomBytes(32).toString("hex"), reachable: loadGraphReachability(graphPath).reachability,
    defaultGraceSeconds: 3_600, completedRetentionSeconds: 7 * 86_400, alertRetentionSeconds: 30 * 86_400,
  });
  const server = createPspServer(service, 10_000);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const http: SimulatorTransport = async request => {
    const response = await fetch(request.url, {
      method: request.method, headers: request.headers, body: request.body ? JSON.stringify(request.body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  // PREDICT's reference client runs the same agent as the APK bundle; Kotlin and SQLite are not covered.
  let client: PspClient | null = null;
  let sentSynthetic: unknown;
  let mono = 1_000;
  const outbox: AgentOutboxItem[] = [];
  const send = fetchPspTransport(origin);
  const agent: TripAgentPort = {
    async start(options) {
      let saved: AgentState | null = null;
      client = new PspClient({
        journal: {
          load: () => saved,
          commit(state, _save, mutations) {
            saved = state;
            for (const mutation of mutations) if (mutation.kind === "outbox.enqueue") outbox.push(mutation.item);
          },
          read: () => outbox,
        },
        now: () => ({ wall_ms: Date.now(), mono_ms: mono }),
        send, onEffect: () => {}, onError: error => assert.fail(String(error)),
      });
      sentSynthetic = (options.plan as { synthetic?: boolean }).synthetic;
      client.dispatch({ kind: "user", cmd: { kind: "activate", plan: options.plan as never, grace_s: 3_600 } });
    },
    async stop() {},
    async command(command) { client!.dispatch({ kind: "user", cmd: command as never }); },
    async getState() {
      return { tripId: client?.state.trip_id ?? null, running: true, state: client?.state ?? null } as never;
    },
  };
  const provider = createAgentCheckIn({
    agent, origin, transport: http,
    wait: async () => {
      await new Promise(resolve => setTimeout(resolve, 15));
      mono += 20_000;
      client?.dispatch({ kind: "tick" });
    },
  });
  try {
    const edges = assessed.segments.flatMap(segment => segment.edgeIds);
    const armed = await provider.register({
      trip, deadline: new Date(Date.now() + 3 * 3_600_000).toISOString(), graceMin: 60, testContact: "family",
      pin: "4821", routeEdgeIds: edges, syntheticRoute: false,
    });
    assert.equal(armed.phase, "armed");
    assert.equal(sentSynthetic, false);
    assert.deepEqual([...(client!.state as AgentState).last_acked_plan!.route_edge_ids], edges);
    console.log(`# real route in the agent plan: ${edges.length} edges, state ${JSON.stringify(client!.state).length} bytes`);
    assert.equal((await provider.arrived!()).phase, "safe");
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a plan without assessed edges is never declared real", async () => {
  const transport: SimulatorTransport = async () => ({
    status: 200, body: { policy_version: "psp-simulator-v1", completed_retention_s: 1, alert_retention_s: 1 },
  });
  const { request } = await newRegistration("http://127.0.0.1:1", transport, {
    trip, deadline: "2026-11-30T15:00:00+05:00", graceMin: 60, testContact: "family", pin: "4821", syntheticRoute: false,
  }, Date.parse("2026-11-30T08:00:00+05:00"));
  assert.equal(request.plan.synthetic, true);
});
