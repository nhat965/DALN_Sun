"""Kiểm tra lô mô phỏng, không mở dữ liệu."""
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from scripts import g04_restart_sweep as s


class Sweep(unittest.TestCase):
    def test_balanced(self):
        for bins in (2,4,16,64):
            values=list(s.schedule(bins))
            self.assertEqual(len(values),3*bins)
            self.assertEqual(set(values),{(x,j) for x in ("single","double","all") for j in range(bins)})
            self.assertEqual(values[3][1],bins//2)
        for bins in (True,0,-2,3,9):
            with self.assertRaises(ValueError):
                list(s.schedule(bins))

    def test_counts_and_resume(self):
        base = dict(idsSHA256="a",switches=3,idtp=4,complete=1,missing=2,fragments=3,
                    issues=[],actions={},changesAfterGap=1,vsOff={"adjacent":{},"gap":{}})
        off = dict(base,idsSHA256="b",switches=4)
        fixed = dict(base,actions={"sameKey":1},vsOff={"adjacent":{"removed":1},"gap":{}})
        m = {"x":dict(natural=base,trials=[dict(arms={"off":off,"repair":fixed})])}
        before = deepcopy(m)
        counts=s.score_counts(m)
        self.assertEqual(counts["x/repair"]["switchesDelta"],-1)
        self.assertEqual(counts["x/repair"]["restored"],1)
        self.assertEqual(m,before)
        with TemporaryDirectory() as d:
            root = Path(d)
            folder = root/"run"
            folder.mkdir()
            (folder/"x").mkdir()
            packet=folder/"x/0.zlib"
            packet.write_bytes(b"evidence")
            s.save(folder/"seal.json",dict(policy={},kind="single",block=0,bins=2,
                   index={"x":{"files":[s.digest(packet)]}}))
            s.save(folder/"metrics.json",dict(results=m,seal=s.digest(folder/"seal.json")))
            s.commit_trial(folder,{},"single",0,2,.1,"synthetic")
            info=s.completed(root,dict(bins=2,policy={}))
            self.assertEqual(s.summarize(info)["single/x/repair"],counts["x/repair"])
            with self.assertRaises(FileExistsError):
                s.save(folder/"done.json",{})
            packet.write_bytes(b"broken")
            with self.assertRaises(ValueError):
                s.completed(root,dict(bins=2,policy={}))
            packet.write_bytes(b"evidence")
            with (folder/"metrics.json").open("a") as f:
                f.write(" ")
            with self.assertRaises(ValueError):
                s.completed(root,dict(bins=2,policy={}))
