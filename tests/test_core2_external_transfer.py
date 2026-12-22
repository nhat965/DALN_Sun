"""Hồi quy X01–X03 với dữ liệu giả lập. Không cần GPU hoặc video người thật."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from scripts.core2 import transfer_video as video, transfer_wild as wild
from scripts.core2.transfer_video import engine, scoring


def point(k, x, cam=1, token="1"):
    return dict(id=k, x=x, y=2., sources=[[cam,token]])


class External(TestCase):
    def test_ledger_and_null_projection(self):
        scope = engine.observations.Scope("test","test","plan","floor",(1,2),2,asset="synthetic")
        local = engine.local_tracks([[[0,0,1,2,.05],[1,1,3,4,.9]]]*6,2,True)
        self.assertEqual(next(iter(local[1][0].values())), (1,False))
        data = list(engine.frames(scope,{1:local,2:local},
                    {1:(lambda r:((1.,1.),1.),None),2:(lambda r:None,None)}))
        self.assertNotEqual(data[0][0].tracklet_id, data[0][1].tracklet_id)
        rows,meta,_ = engine.run(scope,data,floor=lambda p:True)
        self.assertEqual(meta["duelInterventions"],0)
        self.assertEqual(meta["kept"],6)
        self.assertEqual(meta["cameras"]["2"]["outside"],6)
        self.assertEqual(rows["G04"],rows["duel"])
        self.assertTrue(all(sum(map(len,v))==6 for v in rows.values()))
        with self.assertRaises(ValueError):
            list(engine.frames(scope,{1:local},{1:(lambda r:None,None)}))

    def test_anonymous_id_and_order(self):
        rows = [[point("old",1.),point("new",3.,1,"2")]]
        local = [[["2",2,1,4,2,.9],["1",0,1,2,2,.8]]]
        self.assertEqual(video.restore(local,rows)[0][0],["1",2,1,4,2,.9])
        self.assertRaises(KeyError,video.restore,local,[[point("old",1.)]])

    def test_relabel_without_edit_and_ambiguous(self):
        a = [[point("a",1.)],[point("a",1.)],[point("b",1.)]]
        b = [[point("b",1.)],[point("b",1.)],[point("a",1.)]]
        hits = [{0:1},{0:1},{}]
        unchanged = scoring.edge_quality(a,b,hits)
        self.assertEqual(unchanged["added"]["total"],0)
        b[2][0]["id"]="b"
        self.assertEqual(scoring.edge_quality(a,b,hits)["added"]["unknown"],1)
        b[2][0]["x"]=0.
        self.assertRaises(ValueError,scoring.edge_quality,a,b,hits)

    def test_order_and_gaps(self):
        a = [[point("x",1.)],[point("b",1.)],[],[point("c",1.)]]
        b = [[point("y",1.)],[],[],[point("y",1.)]]
        pre = scoring.events(a,[{0:"Z"},{0:"Z"},{},{0:"Z"}])
        post = scoring.events(b,[{0:"Z"},{},{},{0:"Z"}])
        delta = scoring.paired(pre,post,{"Z":1})
        self.assertEqual(delta["adjacent"]["common"],0)
        self.assertEqual(delta["adjacent"]["beforeOnlyChanges"],1)
        self.assertEqual(delta["gap"]["common"],0)
        self.assertEqual(delta["gap"]["improved"],0)

    def test_one_camera_gt(self):
        sample = '<object id="7"><box xc="5" yc="5" w="10" h="10"/></object>'
        text = '<dataset name="demo">' + ''.join(
            f'<frame number="{i}"><objectlist>{sample}</objectlist></frame>' for i in (0,1))+'</dataset>'
        def seq(k):
            return [[[i,0.,0.,10.,10.,.9]] for i in ("x",k,k)]
        with TemporaryDirectory() as root:
            xml = Path(root)/"ref.xml"
            xml.write_text(text)
            r = scoring.single({"duel":seq("b"),"K01R":seq("x")},xml,"demo")
            self.assertEqual((r["duel"]["IDSW"],r["K01R"]["IDSW"]),(1,0))
            self.assertEqual(r["K01R"]["IDF1"],1.)
            self.assertEqual(r["K01R"]["unlabelled"],1)
            self.assertRaises(ValueError,scoring.prefix,xml,"other",3)
            xml.write_text(text.replace('number="1"','number="2"'))
            self.assertRaises(ValueError,scoring.prefix,xml,"demo",3)

    def test_scope_and_seal(self):
        result = {"duel":[[point("x",0.)]]}
        pin = scoring.pins(result)
        scoring.verify(result,pin)
        result["duel"][0][0]["x"] = 2.
        self.assertRaises(ValueError,scoring.verify,result,pin)
        self.assertTrue(video.citic_floor([30.,12.]))
        self.assertFalse(engine.wild.floor([30.,12.]))
        with TemporaryDirectory() as root:
            dst = Path(root)/"archive.zip"
            dst.write_bytes(b"test")
            with self.assertRaises(ValueError), wild.reader(dst,engine.wild.zipper):
                pass

    def test_absent_is_not_a_missed_track(self):
        real = [[point("p",1.)] for _ in range(21)]
        real[12] = []
        pred = [[point("G",1.)] for _ in real]
        pred[15] = []
        m = scoring.floor({"duel":pred},real,2)["duel"]
        self.assertEqual(m["common10s"]["before"]["absent"],1)
        self.assertEqual(m["common10s"]["before"]["missing"],1)
        self.assertEqual(m["fn"],1)
        self.assertEqual(m["fp"],1)
        self.assertEqual(m["common10s"]["starts"],1)
