"""S12 · Chẩn đoán hai pha synthetic, đối chiếu biên và phiếu nguồn."""
import unittest

from scripts import g04_cycle_stress as study, g04_duel_continuity_score as scorer
from scripts import g04_source_alignment as alignment, g04_follow_phases as phases


class CycleStress(unittest.TestCase):
    def test_link(self):
        a = dict(x=0., y=0., id="a", sources=[[1, "z"]])
        b = dict(a, id="b")
        frames = [[a],[b],[a]]
        truth = [[dict(x=0.,y=0.,id="0")]] * 3
        tags = [{(1,"z"):"0"}] * 3
        values = study.compare(truth, frames, [[a]]*3, scorer, phases, alignment, tags, 2)
        self.assertEqual(values["adjacent"], dict(removed=2,introduced=0))
        self.assertEqual(values["transitions"], {})
        self.assertEqual(values["phases"]["complete"]["delta"], 1)

    def test_missing(self):
        a = dict(x=0., y=0., id="a", sources=[[1,"z"]])
        frames = [[a],[],[a]]
        truth = [[dict(x=0.,y=0.,id="0")]] * 3
        tags = [{}] * 3
        result = study.compare(truth, frames, frames, scorer, phases, alignment, tags, 2)
        self.assertEqual(result["origin"]["missing"], 1)
        self.assertEqual(result["lost"], 0)
        self.assertEqual(result["phases"]["missing"]["delta"], 0)
