"""S06 · Từ chối lệch mẫu, điểm và pha gốc trước khi tổng hợp."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from scripts import g04_phase_sweep as sweep


class LockedSchedule(TestCase):
    def setUp(self):
        temp=TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder=Path(temp.name)
        packet=self.folder/"synthetic"
        packet.mkdir()
        files={}
        for mode in sweep.MODES:
            file=packet/(mode+".json")
            sweep.save(file,[])
            files[mode]=sweep.digest(file)
        self.spec=dict(index=dict(synthetic=dict(meta=dict(fps=15),files=files)),policy=dict(phase=0))
        self.metrics=dict(synthetic={k:{"switches":1} for k in sweep.MODES})
        sweep.save(self.folder/"seal.json",self.spec)
        sweep.save(self.folder/"metrics.json",dict(seal=sweep.digest(self.folder/"seal.json"),
                   results=self.metrics,release=False,control="id5_gap"))

    def test_accept_right_phase_and_reject_other(self):
        sweep.check(self.folder,self.spec,0,self.metrics)
        with self.assertRaises(ValueError):
            sweep.check(self.folder,self.spec,1,self.metrics)

    def test_reject_shifted_control_and_modified_prediction(self):
        self.metrics["synthetic"]["full"]["switches"]=0
        with self.assertRaises(ValueError):
            sweep.check(self.folder,self.spec,0,self.metrics)
        self.metrics["synthetic"]["full"]["switches"]=1
        (self.folder/"synthetic"/"local.json").write_bytes(b"1")
        with self.assertRaises(ValueError):
            sweep.check(self.folder,self.spec,0,self.metrics)
