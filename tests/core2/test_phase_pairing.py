"""QA-R23. Giữ tổng 150 pha, giữ cả tập mốc nhưng tráo hai người."""
from unittest import TestCase
from unittest.mock import patch

from scripts.core2 import phase_seal, pairing_seal, windows


def evidence():
    truth = [[dict(id="a",x=0,y=0),dict(id="b",x=2,y=0)] for _ in range(300)]
    rows = [[dict(id="u",x=0,y=0,sources=[]),dict(id="v",x=2,y=0,sources=[])] for _ in truth]
    return rows, (dict(fps=15),truth,None,[{} for _ in truth])


def measure(matches):
    def result(rows,*args):
        core = {"known_"+k:0 for k in windows.FIELDS[1:]}
        return dict(metrics=dict(core,known_same=300,changesAfterGap=0)), [matches for _ in rows], None,None
    return result


class TestMatching(TestCase):
    def test_preserve_all_masks_swap_people(self):
        rows,inputs = evidence()
        normal = {0:"a",1:"b"}
        swapped = {0:"b",1:"a"}
        metric = windows.score.metric
        with patch.object(metric,"metric",measure(normal)):
            cert = phase_seal.Certified("s",inputs,rows,"ref",verify_xy=True)
            old = windows.compare(rows,inputs,cert.control)
            trial, _ = cert.check(rows,"first",old)
        with patch.object(metric,"metric",measure(swapped)):
            self.assertEqual(windows.compare(rows,inputs,cert.control),old)
            other = phase_seal.compare("s",rows,inputs,cert.control)
            self.assertEqual(other["commonSHA"],trial["commonSHA"])
            self.assertNotEqual(other["pairsSHA"],trial["pairsSHA"])
            with self.assertRaisesRegex(ValueError,"cặp ghép"):
                cert.check(rows,"new",old)
            with self.assertRaisesRegex(ValueError,"cặp ghép"):
                phase_seal.Certified("s",inputs,rows,"ref",verify_xy=True)
            with patch.object(metric.audit,"matches",return_value=swapped):
                with self.assertRaisesRegex(ValueError,"Bất đồng"):
                    phase_seal.Certified("s",inputs,rows,"ref",verify_xy=True)

    def test_rebuild_matrix_boundary_ties_and_empty(self):
        actors = [dict(id="b",x=2.,y=1.),dict(id="a",x=1.,y=1.)]
        rows = [dict(id="y",x=1.5,y=1.),dict(id="x",x=1.5,y=1.),dict(id="z",x=1.,y=1.501)]
        for ref in (actors,actors[::-1],actors[:1],[]):
            for row in (rows,rows[::-1],rows[:1],rows[2:],[]):
                self.assertEqual(pairing_seal.spatial(row,ref),windows.score.metric.audit.matches(row,ref,0))
        for improper in (actors+actors, [dict(id="z",x=float("nan"),y=0)]):
            with self.assertRaises(ValueError):
                pairing_seal.spatial(improper,actors)

    def test_cannot_drop_last_frame_or_outside_indices(self):
        rows, inputs = evidence()
        truth = inputs[1]
        mapping = [{0:"a",1:"b"} for _ in truth]
        normal = pairing_seal.pin("s",truth,rows,mapping,xy=True)
        mapping[-1] = {0:"b",1:"a"}
        self.assertNotEqual(normal,pairing_seal.pin("s",truth,rows,mapping))
        for bad in ({-1:"a"},{2:"b"},{0:"b",1:"b"},{True:"a"}):
            mapping[-1] = bad
            with self.assertRaises(ValueError):
                pairing_seal.pin("s",truth,rows,mapping)
