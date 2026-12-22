"""D18 · Chỉ dùng nguồn synthetic."""
import unittest
from scripts import g04_cycle_impact as impact


class TestImpact(unittest.TestCase):
    def test_pairing_and_privacy(self):
        rows = [[dict(id=i)] for i in "aba"]
        revised = [[dict(id="a")]]*3
        matches = [{0:"actor-private"}]*3
        stats = impact.compare([rows,revised],[matches,matches],2)
        self.assertEqual(stats["reduction"]["up"],1)
        self.assertEqual(stats["largestRemoved"],2)
        self.assertEqual(stats["impact"]["missing"]["windows"]["delta"],-1)
        self.assertNotIn("actor-private",str(stats))

    def test_other(self):
        frames = [[dict(id="a")]]*4
        starts = [{0:"p"}, {}, {0:"z"}, {0:"p"}]
        samples = list(impact.windows(frames,starts,3))
        self.assertEqual(samples[0][1],dict(unpaired=1,other=1,same=1))

    def test_unmatched(self):
        with self.assertRaisesRegex((RuntimeError,ValueError),"Khác mốc"):
            impact.compare([[],[]],[[{0:"a"}],[{}]],1)

    def test_repeated(self):
        with self.assertRaises(ValueError):
            list(impact.windows([[dict(id="a")]*2,[]],[{},{}],1))
