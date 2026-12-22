"""Không dùng ảnh thật. Các tình huống nhỏ có đáp án xác định."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from scripts.core2 import oracle as o


class TestOracle(unittest.TestCase):
    def test_canonical_nested_report(self):
        with TemporaryDirectory() as tmp:
            a = o.runtime.write(Path(tmp)/"a", {"stats": [{"x": 1, "y": 2}]})
            b = o.runtime.write(Path(tmp)/"b", {"stats": [{"y": 2, "x": 1}]})
            self.assertEqual(a, b)
            with self.assertRaises(FileExistsError):
                o.runtime.write(Path(tmp)/"a", {})

    def test_shadow_cannot_drop_non_projected_observation(self):
        entry = dict(observations=[dict(camera=1, local="42", projected=[1, 2, 0.3]),
                                   dict(camera=5, local="42", projected=None)])
        tags = {(1, "42"): "a", (5, "42"): "b"}
        pts = o.project(entry, tags, {"a": (3, 4), "b": (8, 9)}, "projection")
        result = o.replace_projection(entry, pts)
        self.assertEqual(result["observations"][0]["projected"], [3, 4, 0.3])
        self.assertEqual(result["observations"][1], entry["observations"][1])
        self.assertEqual(entry["observations"][0]["projected"], [1, 2, 0.3])
        with self.assertRaises(ValueError):
            o.replace_projection(entry, {})

    def test_partition_mixed_group(self):
        tokens = [(i, "1") for i in (1, 2, 3, 4)]
        tags = {tokens[0]: "a", tokens[1]: "b", tokens[3]: "a"}
        d = dict(groups=[dict(sources=tokens[:3]), dict(sources=tokens[3:])])
        self.assertEqual(len(o.partitions(d, tags, "split")), 4)
        blocks = o.partitions(d, tags, "regroup")
        self.assertEqual(blocks, [(tokens[0], tokens[3]), (tokens[1],), (tokens[2],)])
        self.assertEqual(len(o.partitions(d, {}, "split")), 2)

    def test_remap_preserves_source_and_camera(self):
        rows = [dict(sources=[[1, "7"], [3, "7"]])]
        tokens, reverse = o.retoken(rows, {(1, "7"): "1", (3, "7"): "1"})
        self.assertEqual([reverse[tuple(k)] for k in tokens[0]["sources"]], rows[0]["sources"])
        with self.assertRaises(ValueError):
            o.retoken([dict(sources=[[1, "7"], [1, "8"]])], {(1, "7"): "a", (1, "8"): "a"})

    def test_gap_is_not_an_observation(self):
        z = (1, "7")
        raw = [dict(observations=[dict(camera=1, local="7")])] * 3
        tags = [{z: "a"}, {}, {z: "a"}]
        self.assertEqual(o.bracket(raw, tags)[1], {z: "a"})
        self.assertFalse(tags[1])
        raw[1] = dict(observations=[])
        self.assertEqual(o.bracket(raw, tags), tags)

    def test_oracle_identity_separates_gaps(self):
        rows = [[{"id": "x"}], [], [{"id": "y"}]]
        hits = [{0: "ref"}, {}, {0: "ref"}]
        for bridge in (True, False):
            result = o.identity_oracle(rows, hits, bridge)
            self.assertEqual(result[0][0]["id"] == result[2][0]["id"], bridge)
            self.assertEqual(result[1], [])
