"""D17 · So cả nhóm nguồn và từ chối mất khung."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from scripts import g04_cycle_replay as trial


class TestReplay(unittest.TestCase):
    def test_changes(self):
        row = [dict(id="a", sources=[[1,"x"]])]
        self.assertEqual(trial.changed_frames([row,[]],[row,[]]),0)
        self.assertEqual(trial.changed_frames([row,[]],[[dict(row[0],sources=[[2,"x"]])],[]]),1)
        with self.assertRaises(ValueError):
            trial.changed_frames([row],[])

    def test_seal(self):
        with TemporaryDirectory() as d:
            path = Path(d)/"S12-0"
            path.mkdir()
            (path/"seal.json").write_bytes(b"{}")
            with self.assertRaisesRegex((ValueError,RuntimeError),"Khác dấu"):
                list(trial.verified(Path(d),0))
