"""Đối chứng S07 trên dữ liệu synthetic, không cần nạp camera."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from scripts import g04_history_stress as sweep


class Stress(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.folder = self.root/"synthetic"
        self.folder.mkdir()
        policy = dict(parent=sweep.T29,parentMetrics=sweep.SCORES,modes=list(sweep.MODES))
        self.plan = dict(policy=policy,keys=["generic"],inputs={"control-000-00":dict(seal="test")})
        self.data = self.folder/"generic.zlib"
        self.data.write_bytes(b"synthetic")
        self.case = list(sweep.joint.ZERO)
        sweep.save(self.folder/"seal.json",dict(case=self.case,policy=policy,source="test",
                   files=dict(generic=sweep.digest(self.data))))
        self.pin = sweep.digest(self.folder/"seal.json")

    def write_scores(self, modes):
        path = self.folder/"metrics.json"
        sweep.save(path,dict(seal=self.pin,control=sweep.CONTROL,release=False,status="BLOCKED",
                   results=dict(generic={k:{} for k in modes})))
        sweep.save(self.folder/"done.json",dict(case=self.case,exit=0,seal=self.pin,metrics=sweep.digest(path)))

    def test_changed_input_and_corrupt_stored_output(self):
        self.write_scores(sweep.MODES)
        self.assertEqual(len(sweep.completed(self.root,self.plan)),1)
        self.plan["inputs"]["control-000-00"]["seal"] = "wrong"
        with self.assertRaises(ValueError):
            sweep.completed(self.root,self.plan)
        self.plan["inputs"]["control-000-00"]["seal"] = "test"
        self.data.write_bytes(b"other")
        with self.assertRaises(ValueError):
            sweep.completed(self.root,self.plan)

    def test_no_missing_branch_permitted(self):
        self.write_scores(sweep.MODES[:2])
        with self.assertRaises(ValueError):
            sweep.completed(self.root,self.plan)

    def test_no_seed_selection(self):
        self.assertEqual(sweep.CASES[0],sweep.joint.ZERO)
        self.assertEqual(len(set(sweep.CASES)),97)
