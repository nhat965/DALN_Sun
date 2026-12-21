"""Dữ liệu synthetic kiểm niêm phong trước đánh giá M11."""
import unittest
from hashlib import sha256
import json
from scripts.shopmap_held_sources import plan


class HeldSources(unittest.TestCase):
    def packet(self):
        cams=list("ABCD")
        obj=dict(id="s",kind="shelf",views=["A","B"],viewCount=2,reproducedFolds=3,
                 byOmittedCamera={"A":{},"B":{},"C":None,"D":{}})
        doc=dict(site="synthetic",frameId="shopmap:m",sceneCalibration="v",experiment="M08",
                 status="MAP_ONLY",provenance="reconstructed",scaleVerified=False,
                 protocol=dict(fixedFloor=True),results=dict(cameraCount=4,objectCount=1,objects=[obj],
                     leaveOneOut=[dict(omittedCamera=c) for c in cams]))
        packet=json.dumps(doc).encode()
        return packet,sha256(packet).hexdigest()

    def test_all_triples_sealed_without_truth(self):
        results=plan(*self.packet(),3)
        self.assertEqual(len(results["index"]),4)
        self.assertEqual(sum(bool(r["flags"]["source"]) for r in results["index"]),3)
        self.assertTrue(all(r["flags"]["all_support"] for r in results["index"]))
        self.assertFalse(results["release"])

    def test_reject_drift_and_invalid_size(self):
        raw,pin=self.packet()
        with self.assertRaises(ValueError):
            plan(raw+b" ",pin,3)
        for count in (0,True,4,-1):
            with self.assertRaises(ValueError):
                plan(raw,pin,count)
