"""S04. Niêm phong và phân biệt mốc có nhãn khi mất quan sát."""
import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from scripts.core2 import runtime, offline_stress, offline_assess


class OfflineStressTest(TestCase):
    def test_unknown_reference_cannot_explain_known_degradation(self):
        control = dict(idf1=.7, switches=8, other=80, missing=8, known_other=4, known_missing=8,
                       strictMixed=3, tp=42, fp=4, fn=1)
        new = dict(control, idf1=.64, switches=10, other=82, known_other=6, missing=11, known_missing=10)
        r = offline_assess.loss(new, control, "63am-retail_3")
        self.assertEqual(r["warnings"], ["missing", "idf1"])
        self.assertEqual(r["observedWarnings"], ["known_other", "idf1"])
        r = offline_assess.loss(new, control, "retail0-c")
        self.assertEqual(r["observedWarnings"], r["warnings"])

    def test_wrong_session_or_auxiliary_file(self):
        with TemporaryDirectory() as d:
            folder = Path(d)
            files = {}
            for n in ("control", *offline_stress.ARMS, "decisions", "sources", "timing", "evidence"):
                path = folder/(n+(".jsonl.gz" if n in ("sources", "evidence") else ".json"))
                files[n] = runtime.write(path, [n])
            pin = runtime.write(folder/"seal.json", dict(config="c", input="x", parentCase="p",
                                session="r", case="clean", files=files))
            def verify(key):
                return offline_stress.validate_case(folder, "c", "x", "p", key, "clean", pin)
            self.assertEqual(verify("r"), files)
            with self.assertRaisesRegex(ValueError, "khóa con"):
                verify("other")
            (folder/"timing.json").write_bytes(b"{}")
            with self.assertRaisesRegex(ValueError, "thay đổi timing"):
                verify("r")

    def test_record_each_source_once_and_keep_order(self):
        with TemporaryDirectory() as d:
            folder = Path(d)
            a, b, c = (1, 1), (2, 1), (3, 2)
            def check(sources, n=3):
                with gzip.open(folder/"evidence.jsonl.gz", "wt", encoding="utf-8") as f:
                    f.write(json.dumps([[0, 0, [a, b], 1], [0, 0, [c], -1]])+"\n")
                return offline_assess.score_evidence(
                    folder, {"counts": dict(outside=0, read=n)}, [[(0, *p, 5) for p in (a, b, c)]],
                    [{a: 0, b: 1, c: 0}], [[[{"sources": s}]] for s in ([a, b], sources)])
            r = check([a, b])
            self.assertEqual((r["input"], r["retained"], r["mixed"], r["different"]), (3, 2, 1, 1))
            with self.assertRaisesRegex(ValueError, "Mất nguồn"):
                check([b, a])
            with self.assertRaisesRegex(ValueError, "mẫu số"):
                check([a, b], n=4)
