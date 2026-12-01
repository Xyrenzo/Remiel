import unittest

from freeze_val import effective_files

GRAPH = "data/geo/roads.geojson"
GOLD = "data/qa_labels/val.gold.jsonl"


def manifest(files):
    return {"files": {GRAPH: "old", GOLD: "gold"},
            "repins": [{"pinned_at": "t", "reason": "r", "evidence": ["e"], "files": files}]}


class RepinTest(unittest.TestCase):
    def test_graph_repin_replaces_the_hash_and_keeps_the_original(self):
        frozen = manifest({GRAPH: "new"})
        self.assertEqual(effective_files(frozen), {GRAPH: "new", GOLD: "gold"})
        self.assertEqual(frozen["files"][GRAPH], "old")

    def test_gold_labels_cannot_be_repinned(self):
        with self.assertRaisesRegex(ValueError, "cannot be re-pinned"):
            effective_files(manifest({GOLD: "other"}))

    def test_repin_needs_a_reason_and_evidence(self):
        frozen = manifest({GRAPH: "new"})
        frozen["repins"][0]["evidence"] = []
        with self.assertRaisesRegex(ValueError, "evidence"):
            effective_files(frozen)


if __name__ == "__main__":
    unittest.main()


class OriginTest(unittest.TestCase):
    """The val split was renamed on 2026-12-01; each file must trace to the hash its first freeze recorded."""

    def test_current_val_traces_to_its_archived_freezes(self):
        import json
        from freeze_val import ROOT, check_origin
        frozen = json.loads((ROOT / "data/manifests/val_freeze.json").read_text(encoding="utf-8"))
        self.assertEqual(check_origin(frozen), [])
        wrong = dict(frozen, origin={"data/qa_val.jsonl": {
            "manifest": "data/manifests/history/val_freeze_2026-11-29.json", "path": "data/qa_val.jsonl"}})
        self.assertEqual(len(check_origin(wrong)), 1)
