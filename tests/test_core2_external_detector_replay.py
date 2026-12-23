"""D19. Đổi tên mã nhất quán phải bảo toàn thống kê liên kết."""
from unittest import TestCase

from scripts.core2.transfer_detector_replay import support


class DetectorReplayTest(TestCase):
    def test_contamination_differs_from_fragmentation(self):
        rows = [[dict(id=p) for p in frame] for frame in ("AB","AC","AD","AZ")]
        hits = [{0:"1",1:"2"},{0:"1",1:"2"},{0:"2",1:"3"},{0:"1"}]
        counts = support(rows,hits)
        self.assertEqual(counts,dict(matched=7,codes=4,covered=3,mixed=1,minorityByCode=1,
                                     split=1,minorityByPerson=2))
        other = [[dict(id=v["id"]+"9") for v in f] for f in rows]
        self.assertEqual(counts,support(other,hits))

    def test_empty_and_missing(self):
        self.assertFalse(any(support([[]],[{}]).values()))
        self.assertRaises(ValueError,support,[[]],[{0:"x"}])
        self.assertRaises(ValueError,support,[],[{}])
        self.assertRaises(ValueError,support,[[dict(id="x"),dict(id="y")]],[{0:"z",1:"z"}])
        self.assertRaises(ValueError,support,[[dict(id="x"),dict(id="x")]],[{}])
