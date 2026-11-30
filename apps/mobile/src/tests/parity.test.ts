// The app's assessment and assistant must write the same bytes as the real `safetrip` CLI (separate
// process) on the QA fixtures, with the repository's mitigation catalogue, config and KB.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { askOffline } from "../domain/assistant.ts";
import type { Question } from "../domain/assistant.ts";
import { assessInput, loadRegion } from "../domain/engine.ts";
import type { TripInput } from "../domain/trip.ts";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const fixtures = join(root, "tests", "acceptance", "fixtures");
const text = (path: string) => readFileSync(path, "utf8");
const kbPath = join(root, "data", "kb", "places.jsonl");
const data = {
  placesJsonl: existsSync(kbPath) ? text(kbPath) : "",
  competition: JSON.parse(text(join(root, "config", "competition.json"))),
};
const regionFor = (graph: string) => loadRegion(text(graph), text(join(root, "data", "mitigations.csv")), "imported", data);
const jsonLines = (path: string) => text(path).split(/\r?\n/).filter(line => line.trim());

function cli(args: string[]): string {
  const directory = mkdtempSync(join(tmpdir(), "remiel-parity-"));
  const out = join(directory, "out.jsonl");
  try {
    const run = spawnSync(process.execPath, [join(root, "apps", "cli", "src", "main.ts"), ...args, "--out", out],
      { cwd: root, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    return text(out);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function tripsOf(path: string): TripInput[] | null {
  try {
    const trips = jsonLines(path).map(line => JSON.parse(line) as TripInput);
    // The app assesses one trip record at a time; duplicate IDs add a file-level warning in the CLI.
    return new Set(trips.map(trip => trip.trip_id)).size === trips.length
      && trips.every(trip => typeof trip.trip_id === "string" && Array.isArray(trip.days)) ? trips : null;
  } catch {
    return null;
  }
}

test("T-001 and the other trip fixtures: app assessment bytes equal `safetrip assess`", () => {
  const compared: string[] = [];
  for (const id of readdirSync(fixtures).sort()) {
    const tripsPath = join(fixtures, id, "trips.jsonl");
    const graph = join(fixtures, id, "graph.geojson");
    if (!existsSync(tripsPath) || !existsSync(graph) || existsSync(join(fixtures, id, "qa.jsonl"))) continue;
    const trips = tripsOf(tripsPath);
    if (!trips) continue;
    const expected = cli(["assess", "--trips", tripsPath, "--graph", graph]);
    const region = regionFor(graph);
    assert.equal(trips.map(trip => assessInput(trip, region).recordJsonl).join(""), expected, id);
    compared.push(id);
  }
  assert.ok(compared.includes("AT-01"), "T-001 fixture compared");
  assert.ok(compared.length > 20, `compared ${compared.length}`);
});

test("Q-001 and the other question fixtures: app answer bytes equal `safetrip ask`", async () => {
  let compared = 0;
  for (const id of readdirSync(fixtures).sort()) {
    const qa = join(fixtures, id, "qa.jsonl");
    const tripsPath = join(fixtures, id, "trips.jsonl");
    const graph = join(fixtures, id, "graph.geojson");
    if (!existsSync(qa) || !existsSync(tripsPath) || !existsSync(graph)) continue;
    const trips = tripsOf(tripsPath);
    if (!trips) continue;
    const region = regionFor(graph);
    for (const line of jsonLines(qa)) {
      const question = JSON.parse(line) as Question;
      const trip: TripInput | undefined = trips.find(entry => entry.trip_id === question.context?.trip_id);
      if (!trip) continue;
      const directory = mkdtempSync(join(tmpdir(), "remiel-parity-q-"));
      const single = join(directory, "q.jsonl");
      writeFileSync(single, line + "\n");
      const expected = cli(["ask", "--questions", single, "--trips", tripsPath, "--graph", graph, "--no-dense"]);
      rmSync(directory, { recursive: true, force: true });
      assert.equal((await askOffline(question, trip, region)).recordJsonl, expected, `${id} ${question.qid}`);
      compared += 1;
    }
  }
  assert.ok(compared > 0, "at least one question compared");
});
