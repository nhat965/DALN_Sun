"""Hình học và đối chứng K20 chuyển miền. Dữ liệu giả lập, không nạp trọng số người thật."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from scripts.core2 import transfer_engine as engine, transfer_rays as rays, transfer_trace as trace
from scripts.core2 import transfer_conditional as driver, transfer_check as qa, context_replay as ctx

np = engine.wild.np


def fixture():
    c = np.array([1.,2.,5.])
    r = np.diag([1.,-1.,-1.])
    k = np.array([[100.,0.,320.],[0.,100.,180.],[0.,0.,1.]])
    pair = [k @ np.column_stack((r[:,:2],r[:,2]*h-r@c)) for h in (0.,1.7)]
    direct = engine.geometry.PlaneCamera(tuple(c),tuple(r.flatten()),(100.,100.,320.,180.))
    scope = engine.observations.Scope("test","syn","map","unit",(1,2),2,asset="synthetic")
    local = [[["a",308.,132.,336.,210.,.9]] for _ in range(5)]
    streams = {i:(local,[{"a":(0,False)} for _ in local]) for i in scope.cameras}
    def plane(u,v,z):
        return direct.intersect(u,v,z)[0]
    proj = {i:(lambda row:(plane(322,210,0.),1.),plane) for i in scope.cameras}
    data = [{o.sample.token:o for o in f} for f in engine.frames(scope,streams,proj)]
    return scope,pair,direct,data,proj


class Conditional(TestCase):
    def test_exact_rays_without_fictitious_intrinsics(self):
        scope,pair,direct,data,proj = fixture()
        rig = {i:rays.from_planes(pair,zoom=1) for i in scope.cameras}
        validations = rays.verify(rig,proj,data)
        self.assertEqual(validations[1]["pairs"],30)
        self.assertLess(validations[1]["maximum"],1e-12)
        o = data[0][1,"a"]
        args = dict(height=1.7,raster=(640,360),margin=2)
        before = rays.axes.axis(o,{1:direct},**args)
        after = rays.axis(o,rig,**args)
        for name in ("unit","origin","levels","span"):
            np.testing.assert_allclose(getattr(before,name),getattr(after,name),rtol=0,atol=1e-12)
        self.assertEqual(before.border,after.border)
        rig[1] = rays.from_planes(pair,zoom=2)
        self.assertRaises(ValueError,rays.verify,rig,proj,data)

    def test_reject_camera_mix(self):
        _,pair,_,_,_ = fixture()
        pair[1][0,0] += 1
        self.assertRaises(ValueError,rays.from_planes,pair)
        self.assertRaises(ValueError,rays.SourceRay,(0.,0.,1.),np.zeros((3,3)))

    def test_control_is_same_live_and_offline(self):
        scope,pair,_,data,_ = fixture()
        rig = {i:rays.from_planes(pair,zoom=1) for i in scope.cameras}
        zeros = [0.] * len(ctx.model.features("joint"))
        model = ctx.model.build("joint",zeros,0.)
        fit = {k:model for k in driver.FOLDS}
        actual,log,stats = driver.extract(engine,ctx,rays,scope,data,rig,fit)
        def floor(p):
            return True
        rows,_ = driver.offline(engine,scope,data,floor,actual,log)
        expected,_,_ = engine.run(scope,[tuple(f.values()) for f in data],floor=floor)
        for key in ("K01R","K07","K14R"):
            self.assertEqual(driver.runtime.digest(rows[key]),driver.runtime.digest(expected[key]))
        for k in driver.FOLDS:
            self.assertEqual(stats[k]["applied"],0)
            self.assertEqual(rows[k+"_live"],rows["K01R"])
            self.assertEqual(rows[k+"_offline"],rows["K14R"])
        truth = [[dict(id="person",x=1.1,y=.5)] for _ in data]
        contrasts = driver.comparisons(rows,truth,2,lambda _:True,trace)
        self.assertEqual(contrasts["R0_live"]["pairs"]["adjacent"]["common"],4)

    def test_never_pool_different_metric_families(self):
        sample = dict(active=3,reference=3,IDTP=1,IDFP=2,IDFN=2,IDSW=2,Frag=0,frames=3,tp=2,fp=1,fn=1,IDF1=1/3)
        other = dict(sample,active=1,reference=1,IDFP=0,IDFN=0,IDSW=0,tp=1,fp=0,fn=0,IDF1=1.)
        totals = qa.aggregate([sample,other])
        self.assertEqual(totals["IDF1"],.5)
        self.assertAlmostEqual(totals["macroIDF1"],2/3)
        self.assertRaises(ValueError,qa.aggregate,[dict(sample,IDFP=0)])
        self.assertRaises(ValueError,qa.aggregate,[])
        with TemporaryDirectory() as tmp:
            self.assertRaises(ValueError,qa.pair,Path(tmp),"a","a")

    def test_zero_switch_reference_cannot_claim_ten_percent(self):
        row = dict(idf1=.7,switches=0,minorityRows=3,fn=5,changesAfterGap=2,complete=9,
                   vsDuel=dict(adjacent=dict(improved=2,reductionOnCommon=3)))
        self.assertEqual(qa.gate(row,dict(row,idf1=.5)),["switches"])
        self.assertIn("fn",qa.gate(row,dict(row,fn=4)))
