"""S05 · Lô synthetic, ngăn dùng nhầm điều kiện hoặc đối chứng."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from scripts import g04_joint_stress as study


class JointStress(unittest.TestCase):
    def setUp(self):
        root=TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.root=Path(root.name)
        self.case=("point",50,5)
        self.name=study.case_name(self.case)
        self.spec=dict(inputs={self.name:dict(seal="input")},keys=["test"],policy=dict(test=True))

    def packet(self,folder,mode="id5_gap",release=False):
        folder.mkdir()
        (folder/"test.zlib").write_bytes(b"test")
        study.save(folder/"seal.json",dict(files=dict(test=study.digest(folder/"test.zlib")),
                   parent=study.T25,case=list(self.case),source="input",policy=self.spec["policy"]))
        seal=study.digest(folder/"seal.json")
        study.save(folder/"metrics.json",dict(seal=seal,control=mode,release=release,
                   results=dict(test=dict(id5_gap={},joint={}))))
        study.save(folder/"done.json",dict(case=list(self.case),exit=0,seal=seal,
                   metrics=study.digest(folder/"metrics.json")))

    def test_same_trial_twice(self):
        self.packet(self.root/"a")
        self.assertEqual(set(study.completed(self.root,self.spec)),{self.case})
        self.packet(self.root/"b")
        with self.assertRaises(ValueError):
            study.completed(self.root,self.spec)

    def test_corrupt_layer(self):
        self.packet(self.root/"a")
        (self.root/"a"/"test.zlib").write_bytes(b"changed")
        with self.assertRaises(ValueError):
            study.completed(self.root,self.spec)

    def test_reject_other_control(self):
        self.packet(self.root/"a",mode="id5")
        with self.assertRaises(ValueError):
            study.completed(self.root,self.spec)

    def test_release_not_allowed(self):
        self.packet(self.root/"a",release=True)
        with self.assertRaises(ValueError):
            study.completed(self.root,self.spec)
