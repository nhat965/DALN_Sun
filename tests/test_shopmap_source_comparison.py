"""Chứng cứ synthetic có bộ đếm chứa lỗi nhưng đã được niêm phong lại."""
from hashlib import sha256
from itertools import combinations
import json
import unittest

from scripts.shopmap_source_warnings import evaluate


class Comparison(unittest.TestCase):
    def setUp(self):
        cameras=list("ABC")
        o=dict(id="x",views=["A"],kind="shelf",viewCount=1,reproducedFolds=2,
               byOmittedCamera=dict(A=None,B={},C={}))
        common=dict(site="synthetic",status="MAP_ONLY",module="test",inputs={})
        self.one=dict(**common,experiment="M08",frameId="shopmap:test",sceneCalibration="v",
                      scaleVerified=False,provenance="reconstructed",
                      protocol=dict(fixedFloor=True,shelfKinds=["shelf"]),
                      results=dict(objects=[o],cameraCount=3,objectCount=1,
                                   leaveOneOut=[dict(omittedCamera=c) for c in cameras]))
        self.folds=[]
        for pair in combinations(cameras,2):
            counts=dict(flagKept=1,flagLost=0,clearLost=0,clearKept=0)
            item=dict(kept=1,lost=0,keptIds=["x"],single=counts,unstable=counts)
            self.folds.append(dict(omitted=pair,all=item,shelves=item))
        self.two=dict(**common,study="M09",release=False,mapVersion="test",fixedFloor=True,
                      results=dict(folds=self.folds,shelfIds=["x"]))

    def run_comparison(self):
        a,b=[json.dumps(v).encode() for v in (self.one,self.two)]
        return evaluate(a,sha256(a).hexdigest(),b,sha256(b).hexdigest())

    def test_nonmonotone_loss_is_counted(self):
        result=self.run_comparison()
        self.assertEqual(result["results"]["shelves"]["source"]["flagKept"],2)

    def test_incorrect_counts(self):
        self.folds[0]["all"]["single"]["flagKept"]=2
        with self.assertRaises(ValueError):
            self.run_comparison()

    def test_duplicated_object_name(self):
        self.folds[0]["all"]["keptIds"].append("x")
        with self.assertRaises(ValueError):
            self.run_comparison()
