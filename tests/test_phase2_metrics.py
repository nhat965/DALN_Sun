"""Kiểm thử bộ đếm bổ sung, giữ nguyên cách chấm hồi quy."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from scripts import phase2_metrics as score


class TestEvidence(unittest.TestCase):
    def test_unknown_is_not_lost(self):
        result=score.eligible_windows({(0,"a"):["same","other","missing","unpaired"]},
                                      [{"a"},{"a"},{"a"},set(),{"a"}])["a"]
        self.assertEqual(result["known"],3)
        self.assertEqual(result["unknown"],1)
        self.assertEqual(result["known_missing"],0)

    def test_compression(self):
        with TemporaryDirectory() as folder:
            paths=[Path(folder)/name for name in ("one.gz","two.gz")]
            for p in paths:
                with score.trace.output_trace(p) as f:
                    f.write("Thử nghiệm\n")
            self.assertEqual(paths[0].read_bytes(),paths[1].read_bytes())
            self.assertEqual(paths[0].read_bytes()[4:8],bytes(4))

    def test_known_transitions(self):
        def trial(states):
            return dict(trajectories=[dict(switches=0)]),[],set(),{(1,1):states}
        left=trial(["other"]*104+["same"]*44+["unpaired"]*50)
        right=trial(["missing"]*148+["same"]*50)
        self.assertEqual(score.contrast(left,right)["states"],
                         {"other>missing":104,"same>missing":44,"unpaired>same":50})
