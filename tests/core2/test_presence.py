"""D09. Tách điểm có khớp trên sàn với phiếu hộp và neo quan sát độc lập."""
from unittest import TestCase

from scripts.core2 import presence


def fixture():
    row = [dict(id="S1", x=1., y=2., sources=[[1, "7"], [2, "7"]])]
    rows = [row, row, [dict(row[0], sources=[[1, "7"]])]]
    event = dict(tick=1, slot=0, left=0, right=2, supportLogit=-1.)
    obs = [dict(camera=c, local="7", box=[2, 3, 14, 23], score=.7) for c in (1, 2)]
    truth = [[dict(id="A", x=1., y=2.)], [dict(id="B", x=4., y=5.)], [dict(id="A", x=1., y=2.)]]
    boxes = [{1: {"A": [2, 3, 14, 23]}, 2: {}}]*3
    votes = [{}, {(1, "7"): "A", (2, "7"): "B"}, {}]
    return rows, [event], [dict(observations=obs)]*3, truth, boxes, votes, 15


class TestPresence(TestCase):
    def test_motion_is_from_first_bottom_center(self):
        first, last = dict(box=[0, 0, 4, 5]), dict(box=[2, 5, 8, 9])
        self.assertEqual(presence.descriptor([first, last, first]), (3, 2, 5., 1/3))

    def test_spatial_miss_voted_mix_and_camera_namespace(self):
        report = presence.measure(*fixture())
        self.assertEqual(report["breakdown"]["ends1"], {"unmatched": 1, "mixed": 1, "voted": 1})
        self.assertEqual(report["codes"][0]["stats"]["initialHit"], 2)
        self.assertEqual(report["initialVoteLevels"]["none"]["miss"], 1)
        self.assertEqual(report["bySource"]["C1/unmatched"]["maxIoU"]["median"], 1.)
        self.assertEqual(report["bySource"]["C2/unmatched"]["maxIoU"]["median"], 0.)

    def test_reject_reuse_of_recovered_end_and_dropped_log(self):
        data = fixture()
        data[1].append(dict(data[1][0], tick=2))
        with self.assertRaisesRegex(ValueError, "Phụ thuộc"):
            presence.measure(*data)
        data[1][1]["tick"] = 99
        with self.assertRaisesRegex(ValueError, "Mất sự kiện"):
            presence.measure(*data)
