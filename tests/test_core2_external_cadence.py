"""Kiểm lịch lấy thưa và nguồn đầu vào CITIC bằng dữ liệu tổng hợp."""
from unittest import TestCase
from unittest.mock import Mock
from scripts.core2 import transfer_cadence as rate


class SampleRateTest(TestCase):
    def test_one_clock_at_all_rates(self):
        n = 4087
        for hz, total in ((25,4087),(5,818),(2,327),(1,164)):
            ids = rate.schedule(n,hz)
            self.assertEqual(len(ids),total)
            self.assertEqual(rate.select(ids,rate.common_positions(ids,n)),list(range(0,n,25)))
            self.assertTrue(all(2*abs(t*hz-i*25) <= hz for i,t in enumerate(ids)))
        self.assertEqual(rate.schedule(101,2),[0,13,25,38,50,63,75,88,100])
        self.assertEqual(rate.schedule(1,2),[0])

    def test_reject_missing_or_repeated_index(self):
        for hz in (True,0,-2,2.,26):
            self.assertRaises(ValueError,rate.schedule,20,hz)
        self.assertRaises(ValueError,rate.schedule,0,2)
        for bad in ([],[-1],[1,1],[1,0],[False,1],[0,4]):
            self.assertRaises(ValueError,rate.select,list(range(4)),bad)
        self.assertRaises(ValueError,rate.common_positions,[0,13,38,50],51)

    def test_same_source_different_location_of_subsampling(self):
        # Mỗi camera có một hộp và một liên kết ở mỗi mốc.
        ids = rate.schedule(26,2)
        raw = {c:[[t] for t in range(26)] for c in (1,2)}
        full = {c:([[[str(t)]] for t in range(26)],[{str(t):(0,False)} for t in range(26)])
                for c in raw}
        api = Mock()
        expected = rate.views(api,raw,full,2,"after",ids)
        self.assertEqual(expected[1][0],[[["0"]],[["13"]],[["25"]]])
        self.assertEqual(expected[2][1][1],{"13":(0,False)})
        api.local_tracks.assert_not_called()
        api.local_tracks.return_value = ([[] for _ in ids],[{} for _ in ids])
        before = rate.views(api,raw,full,2,"before",ids)
        self.assertEqual(len(before),2)
        self.assertEqual(api.local_tracks.call_count,2)
        api.local_tracks.assert_called_with([[0],[13],[25]],2,False)
        self.assertRaises(ValueError,rate.views,api,raw,full,2,"after",[0,12,25])
        self.assertRaises(ValueError,rate.views,api,raw,full,2,"native",ids)
        full[1][1][13] = {"13":(1,False)}
        self.assertRaises(ValueError,rate.views,api,raw,full,2,"after",ids)

    def test_sampled_reference_has_same_anchors(self):
        frames = [[dict(id="p",x=i,y=i/2.)] if i%3 else [] for i in range(4087)]
        targets = frames[::25]
        for hz in (25,5,2,1):
            ids = rate.schedule(len(frames),hz)
            kept = rate.select(frames,ids)
            self.assertEqual(rate.select(kept,rate.common_positions(ids,len(frames))),targets)

    def test_direct_path_equal_at_two_hz_and_offline_rejects_one(self):
        from scripts.core2 import transfer_engine as engine, transfer_eval as scoring
        for hz in (1,2):
            scope = engine.observations.Scope("sim","hall","v","u",(1,2),hz,asset="synthetic")
            streams = {i:([[["x",1.,1.,4.,5.,.9]] for _ in range(6)],
                         [{"x":(0,False)} for _ in range(6)]) for i in scope.cameras}
            projectors = {i:(lambda _:((1.,1.),1.),None) for i in scope.cameras}
            def batch():
                return engine.frames(scope,streams,projectors)
            rows,meta,_ = rate.online(engine,scope,batch(),lambda _:True)
            self.assertEqual(tuple(rows),rate.ONLINE)
            self.assertEqual(meta["kept"],12)
            if hz==2:
                full,_,_ = engine.run(scope,batch(),floor=lambda _:True)
                scoring.verify(rows,scoring.pins({k:full[k] for k in rate.ONLINE}))
            else:
                self.assertRaisesRegex(ValueError,"Tần số khung",engine.run,scope,batch(),floor=lambda _:True)

    def test_preview_does_not_require_unsupported_offline_arm(self):
        item = {"idf1":.3256,"fn":4}
        self.assertEqual(rate.preview({a:item for a in rate.ONLINE}),[("duel",.3256,4),("K01R",.3256,4)])
        self.assertEqual(rate.preview({a:item for a in rate.ARMS})[-1],("K14R",.3256,4))
