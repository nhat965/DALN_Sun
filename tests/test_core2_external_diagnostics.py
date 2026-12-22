"""Hồi quy EXT-D1 và EXT-D2 bằng quan sát giả lập."""
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
import zlib

from scripts.core2 import transfer_engine as engine, transfer_factors as factors, transfer_integrity as io
from scripts.core2 import transfer_trace as trace, transfer_review as review


class ExternalDiagnostics(TestCase):
    def test_reopen_twice_after_crc(self):
        expected = b"test"
        item = ("fake",0,(0,0,zlib.crc32(expected),4,4))
        pin = sha256(expected).hexdigest()
        with TemporaryDirectory() as root:
            path = Path(root)/"sample"
            path.write_bytes(expected)
            with path.open("rb") as stream:
                retries = []
                with patch.object(io.wt,"payload",side_effect=[b"fail",expected,expected]) as reader:
                    self.assertEqual(io.read_checked(path,stream,item,retries,pin),expected)
                    self.assertEqual(len(retries),1)
                    handles = [c.args[0] for c in reader.call_args_list]
                    self.assertEqual(len(set(handles)),3)
                with patch.object(io.wt,"payload",side_effect=[OSError(),expected,b"late"]):
                    self.assertRaises(ValueError,io.read_checked,path,stream,item,[],pin)
                with patch.object(io.wt,"payload",return_value=expected):
                    self.assertRaises(ValueError,io.read_checked,path,stream,item,[],"0"*64)

    def test_review_separates_local_change_and_gap(self):
        def series(ids):
            return [[[k,1,2,4,6,.8]] if k else [] for k in ids]
        pred,local = series("AB.CD"),series("xx.xy")
        # Chiếu lại một mốc trống, giữ hai đoạn có cùng mã cục bộ.
        pred[2], local[2] = [], []
        r = review.compare(pred,local,2)
        self.assertEqual((r["adjacentChanges"],r["gapChanges"],r["observedUnderSecond"]),(1,1,4))
        pred[0][0][2] = 0.
        self.assertRaises(ValueError,review.compare,pred,local,2)
        self.assertRaises(ValueError,review.window,5,3,12)
        self.assertEqual(review.window(0,1,3),[0,0,0,1,2,2])
        links = [((n,0),(n+1,0)) for n in range(20)]
        self.assertEqual(review.selections("demo",links),review.selections("demo",reversed(links)))

    def test_views_scaled_and_duplicate_rejected(self):
        v = dict(viewNum=1,xmin=30,ymin=3,xmax=60,ymax=90)
        actors = [dict(personID=0,views=[v,dict(v,viewNum=0,xmin=-1,xmax=-1)])]
        self.assertEqual(trace.camera_boxes(actors,(1,2)),{1:{},2:{"0":(10.,1.,20.,30.)}})
        actors[0]["views"].append(v)
        self.assertRaises(ValueError,trace.camera_boxes,actors,(1,2))

    def sample(self,hz=2):
        scope = engine.observations.Scope("demo","one","s","m",(1,2),hz,asset="synthetic")
        streams = {}
        for c in scope.cameras:
            ids = ["a","a","b","b","b","b"]
            rows = [[[k,1.,1.,4.,5.,.9]] for k in ids]
            streams[c] = rows,[{k:(0,False)} for k in ids]
        frames = engine.frames(scope,streams,{1:(lambda r:((1.,1.),1.),None),2:(lambda r:((1.1,1.),1.),None)})
        data = [{o.sample.token:o for o in row} for row in frames]
        return scope,streams,data

    def test_twelve_corners_match_and_do_not_change_source(self):
        scope,_,data = self.sample()
        rows, tape, _ = factors.factorial(engine,trace,scope,data,lambda p: True)
        self.assertEqual(len(rows),12)
        direct,_,_ = engine.run(scope,[tuple(r.values()) for r in data],floor=lambda p:True)
        for k in ("K01R","duel","fixed"):
            self.assertEqual(factors.runtime.digest(rows[k]),factors.runtime.digest(direct[k]))
        truth = [[dict(id="1",x=1.,y=1.)] for _ in data]
        score = trace.scoring.floor(rows,truth,scope.fps)
        audit = trace.explain(rows["K01R"],tape["K01R"],truth,lambda _:True,score["K01R"])
        self.assertEqual(audit["reasons"],{"noSupportLongStep":1})
        self.assertEqual(audit["framesWithOwners"],0)
        self.assertEqual(audit["opportunities"],5)
        with self.assertRaises(ValueError):
            trace.explain(rows["K01R"],tape["K01R"],truth,lambda _:True,dict(score["K01R"],switches=99))

    def test_source_exists_with_short_interval(self):
        scope,_,data = self.sample(25)
        rows,tape,_ = factors.factorial(engine,trace,scope,data,lambda p:True)
        truth = [[dict(id="1",x=1.,y=1.)] for _ in data]
        score = trace.scoring.floor(rows,truth,scope.fps)
        audit = trace.explain(rows["K01R"],tape["K01R"],truth,lambda _:True,score["K01R"])
        self.assertEqual(audit["noShared"],1)
        self.assertEqual(audit["reasons"],{})
        self.assertGreater(audit["framesWithOwners"],0)
        self.assertRaises(ValueError,trace.category,trace.Probe.ALLOWED | trace.Probe.OUTSIDE)

    def test_same_voter_split_and_missing_source(self):
        _,streams,data = self.sample()
        gt = [[dict(personID=1,views=[dict(viewNum=c,xmin=3,ymin=3,xmax=12,ymax=15) for c in (0,1)])]
              for _ in data]
        merged = [[dict(sources=list(row))] for row in data]
        single = [[dict(sources=[k]) for k in row] for row in data]
        scores = trace.ballot_audit(merged,single,streams,gt,data)
        self.assertEqual(scores["mutual"]["legacy"]["recall"],1.)
        self.assertEqual(scores["mutual"]["graph"]["splitTicks"],len(data))
        self.assertIsNone(scores["stable"]["graph"]["recall"])
        single[0].pop()
        self.assertRaises(ValueError,trace.ballot_audit,merged,single,streams,gt,data)
