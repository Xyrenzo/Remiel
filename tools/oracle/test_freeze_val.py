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
