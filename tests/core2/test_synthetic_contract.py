"""Ca lỗi R06. Không dựa vào tệp cache, không cần nhãn của người thật."""
from unittest import TestCase
from scripts.core2 import journey, synthetic_contract as contract


class Handoff(TestCase):
    def test_wrong_clock(self):
        sample = dict(fps=15, start=0, clock="frame_index", frames=[[] for _ in range(180)])
        contract.clock(sample)
        for patch in [dict(start=1), dict(fps=30), dict(start=False), dict(clock="seconds"),
                      dict(frames=sample["frames"][:-1])]:
            with self.subTest(patch=next(iter(patch))), self.assertRaises(ValueError):
                contract.clock({**sample, **patch})

    def test_invisible_transition(self):
        self.assertEqual(journey.transitions([0, 0, None, None, 1, 2]), [(0, 1, False), (1, 2, True)])
        self.assertFalse(journey.transitions([None, 0, None, 0, None]))

    def test_unregistered_fixture(self):
        with self.assertRaises(ValueError):
            contract.locked(None, "fake")
