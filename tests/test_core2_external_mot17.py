"""D22. Kiểm đổi tọa độ và nguồn trên hộp mô phỏng."""
from unittest import TestCase

from scripts.core2 import transfer_mot17 as replay


class Mot17Test(TestCase):
    def test_no_clip_and_one_based(self):
        local = [[["3",-2.,0.,5.,4.,.8]]]*2
        rows = replay.mot_rows(local,local,True)
        self.assertEqual(rows[0],[1,3,-1.,1.,7.,4.,1,-1,-1,-1])
        self.assertEqual(rows[1][0],2)
        other = [local[0],[["4",-2.,0.,5.,4.,.8]]]
        self.assertRaises(ValueError,replay.mot_rows,local,other,True)
        self.assertEqual(replay.mot_rows(local,other,False)[1][1],2)
        other[1][0][-1] = .1
        self.assertRaises(ValueError,replay.mot_rows,local,other,False)

    def test_detection_provenance(self):
        frames = [dict(detections=[dict(detectionId="a",score=.9),dict(detectionId="b",score=.9)],
                       observed=[dict(localTrackId=5,detectionId="a",state="ACTIVE",bbox=[2,2,5,9])])]
        tracks = [[["5",2,2,5,9,.9]]]
        replay.validate_local(frames,tracks,[{"5":(0,False)}])
        self.assertRaises(ValueError,replay.validate_local,frames,tracks,[{"5":(1,True)}])
