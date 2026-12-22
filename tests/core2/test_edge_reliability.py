"""D22. Tính điểm độc lập, kiểm phát hiện thay nhật ký và cặp thiếu phiếu."""
from itertools import product
from math import log
from pathlib import Path
from random import Random
from tempfile import TemporaryDirectory
from unittest import TestCase

from scripts.core2 import edge_reliability as r, exchange_checks as checks, runtime


class TestReliability(TestCase):
    def test_exact_examples(self):
        out = r.measure([(.4,0),(.4,1),(.8,1)])
        self.assertEqual(out["auc"],.75)
        self.assertAlmostEqual(out["ece"],.4/3)
        self.assertAlmostEqual(out["logLoss"],-(log(.6)+log(.4)+log(.8))/3)
        self.assertAlmostEqual(out["brier"],(.16+.36+.04)/3)
        self.assertIsNone(r.measure([])["auc"])
        self.assertIsNone(r.measure([(1.,1)])["auc"])
        self.assertEqual(r.measure([(1.,1),(1.,0)])["auc"],.5)
        for bad in ((1.1,1),(float("nan"),0),(.1,2)):
            with self.assertRaises(ValueError):
                r.measure([bad])

    def test_rank_against_exhaustive(self):
        rng = Random(713)
        for _ in range(50):
            a,b = ([rng.randrange(20)/20 for _ in range(35)] for _ in range(2))
            expected = sum((u<v)+.5*(u==v) for u,v in product(a,b))/(len(a)*len(b))
            self.assertAlmostEqual(r.measure([(q,0) for q in a]+[(q,1) for q in b])["auc"],expected)

    def test_missing_and_strata(self):
        a,b,c = (1,"a"),(2,"b"),(3,"c")
        bins = r.Calibration()
        bins.add({(a,b):.1,(b,c):.9},{a:0,b:0,c:1},{a:4,b:6},{4:"P01",6:"P02"})
        stats = bins.report(.2)
        self.assertEqual(stats["all"]["n"],1)
        self.assertEqual(stats["between"]["unknown"],1)
        self.assertEqual(stats["C2"]["eligible"],2)
        self.assertEqual(stats["P02"]["unknown"],1)
        diff = r.effect({(a,b)},{(b,c)},{a:4,b:6})
        self.assertEqual((diff["proven"],diff["netGain"],diff["replacedByUnknown"]),(0,1,1))

    def test_modified_exchange_only(self):
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            def store(name):
                return runtime.write(folder/name,[])
            common = dict(observations=14,changedXY=0,kept=8,changedGroups=0,groupsBefore=6,groupsAfter=4)
            a,b = "control_live","control_offline"
            files = {arm:dict(counts=common,prediction=store(arm+".json"),evidence=store(arm+".jsonl.gz"))
                     for arm in (a,b)}
            path = a+"-exchange.jsonl.gz"
            files[a].update(exchange=store(path),audit=dict(decisions=store(a+"-decisions.jsonl.gz")))
            files[b].update(decisions=store(b+"-moves.json"),segments=store(b+"-segments.json"),
                            transitions=store(b+"-transitions.json"))
            controls = dict(live=files[a],offline=files[b])
            checks.check_files(folder,files,controls)
            (folder/path).write_bytes(b"[1]")
            with self.assertRaisesRegex(ValueError,"exchange"):
                checks.check_files(folder,files,controls)
