// The destination picker on the real knowledge base: tourists' spellings, "did you mean" and speed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { findPlaces, placeChoices, searchPlaces } from "../domain/places.ts";
import type { Region } from "../domain/engine.ts";

const kb = readFileSync(new URL("../../../../data/kb/places.jsonl", import.meta.url), "utf8")
  .trim().split("\n").map(line => JSON.parse(line) as { graph?: { node_id?: string | null } });
// Only the node ids matter to the picker, so a stand-in graph that holds them replaces the 60 MB road graph.
const region = {
  places: kb,
  graph: { nodes: new Map(kb.flatMap(place => place.graph?.node_id ? [[place.graph.node_id, {}]] : [])) },
} as unknown as Region;
const ru = placeChoices(region, "ru");

const typed: Record<string, readonly string[]> = {
  bozzhyra: ["Бочира", "Божзира", "Бозжира", "Bozjyra", "Bozhira", "Бозж", "бочир"],
  "beket-ata": ["Бекет-Ата", "Бикет ата", "Beket ata", "Бекетата"],
  // The salt flat itself has no road node, so the destination is its viewpoint.
  "tuzbair-viewpoint": ["Тузбаир", "Тузбайр", "Tuzbair"],
  sherkala: ["Шерқала", "Шеркала", "шеркола", "Sherqala"],
  karagiye: ["Қарақия", "Карагие"],
  torysh: ["Торыш", "Torysh"],
  "shopan-ata": ["Шопан-Ата", "chopan ata", "шопанота"],
  "np-aktau": ["Ақтау", "Актау", "Актао"],
  "np-zhanaozen": ["Жаңаөзен", "Жанаозен", "жанозен"],
};

test("the picker puts the intended destination first in every interface language", () => {
  for (const language of ["kk", "ru", "en"] as const) {
    const places = placeChoices(region, language);
    for (const [id, queries] of Object.entries(typed)) {
      for (const query of queries) assert.equal(searchPlaces(places, query)[0]?.id, id, `${language} ${query}`);
    }
  }
});

test("a misspelling is offered as 'did you mean', a name as written is not", () => {
  const misspelled = findPlaces(ru, "Бочира");
  assert.equal(misspelled.didYouMean?.name, "Бозжыра");
  assert.equal(findPlaces(placeChoices(region, "en"), "Бочира").didYouMean?.name, "Bozzhyra");
  assert.ok(misspelled.places.every(place => place.id.startsWith("bozzhyra")), "no unrelated destinations");
  for (const query of ["Бозжыра", "Бозжира", "Бозж", "Актау", "beket", ""]) {
    assert.equal(findPlaces(ru, query).didYouMean, null, query);
  }
});

test("places that do not exist stay empty", () => {
  for (const query of ["Алматы", "Астана", "Шымкент", "xyzzy"]) {
    assert.deepEqual(findPlaces(ru, query), { places: [], didYouMean: null }, query);
  }
});

test("an empty or punctuation-only query lists key places first, within the limit", () => {
  for (const query of ["", "  ", "-"]) {
    const { places } = findPlaces(ru, query, 5);
    assert.equal(places.length, 5);
    assert.ok(places[0]?.keyPlace);
  }
});

test("keys are built once, so typing stays fast", () => {
  searchPlaces(ru, "а");
  const queries = [...Object.values(typed).flat(), "мечеть Шопан ата", "гостиница у моря в Актау"];
  const started = performance.now();
  for (const query of queries) searchPlaces(ru, query, 60);
  const each = (performance.now() - started) / queries.length;
  assert.ok(each < 100, `${each.toFixed(1)} ms per keystroke`);
});
