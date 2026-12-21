"""Vật thể synthetic, tách hệ tọa độ và nguồn."""
from hashlib import sha256
import json
import unittest

from packages.shopmap.source_warnings import review


class TestWarnings(unittest.TestCase):
    def setUp(self):
        views=[dict(omittedCamera=k) for k in ("west","east","door")]
        data=dict(id="s",kind="shelf",views=["west","east"],
                  byOmittedCamera={"west":{},"east":{},"door":None})
        x=dict(site="synthetic",experiment="M08",status="MAP_ONLY",frameId="shopmap:m",
               provenance="reconstructed",sceneCalibration="v",scaleVerified=False,
               protocol=dict(fixedFloor=True),results=dict(leaveOneOut=views,objects=[data],
                                                           cameraCount=3,objectCount=1))
        raw=json.dumps(x).encode()
        self.inputs=[raw,sha256(raw).hexdigest(),"synthetic","m","v"]

    def test_default_and_review_only(self):
        self.assertIsNone(review(*self.inputs,["west"]))
        r=review(*self.inputs,["door"],enabled=True)
        self.assertEqual(r["forReview"][0]["criticalAbsent"],["door"])
        self.assertFalse(r["affectsTracking"])

    def test_two_sources_individually_redundant(self):
        self.assertFalse(review(*self.inputs,["west","east"],enabled=True)["forReview"])
        r=review(*self.inputs,["west","east"],enabled=True,mode="all_support")
        self.assertTrue(r["forReview"][0]["noSupportingSource"])

    def test_reject_drift_or_unknown_view(self):
        for i in range(1,5):
            values=list(self.inputs)
            values[i]="other"
            with self.assertRaises(ValueError):
                review(*values,["door"],enabled=True)
        for views in (["else"],["door","door"],["west","east","door"],"east"):
            with self.assertRaises(ValueError):
                review(*self.inputs,views,enabled=True)
