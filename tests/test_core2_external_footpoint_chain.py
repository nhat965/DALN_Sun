"""D27. Quan sát giả lập, kiểm việc chỉ thay vị trí trên giao bốn phương án."""
from unittest import TestCase
from packages.core2 import observations as obs,geometry
from scripts.core2 import transfer_footpoint_chain as chain


class FootpointChainTest(TestCase):
    def setUp(self):
        self.scope = obs.Scope("unit","a","v","m",(1,2),2,asset="synthetic")
        self.frame = obs.Ledger(self.scope).accept(self.scope,0,[
            obs.Sample(1,0,"x",(10.,20.,20.,40.),.9,(15.,40.),geometry.isotropic(.1),.6),
            obs.Sample(1,1,"y",(4.,8.,12.,40.),.8,None,None,0.),
            obs.Sample(2,0,"x",(10.,20.,20.,40.),.9,(15.,40.),geometry.isotropic(.1),.7)])
        self.base = [{v.sample.token:v for v in self.frame}]

    def test_preserve_identity_without_vote_and_unprojected(self):
        a,b,c = self.frame
        proj = chain.project(a,(11,25,21,43),lambda u,v,z:(u,v),lambda q:True)
        self.assertEqual(proj,((15,40),(16,40),(15,43),(16,43)))
        for idx,key in enumerate(chain.foot.AXES):
            r,s,u = next(chain.substitute(self.base,[{a.sample.token:proj}],key))
            self.assertEqual((s,u),(b,c))
            self.assertEqual(r.sample.xy,proj[idx])
            self.assertEqual(r.observation_id,a.observation_id)
            self.assertEqual(chain.replace(r,sample=chain.replace(r.sample,xy=a.sample.xy)),a)
        self.assertEqual(a.sample.xy,(15,40))

    def test_no_intervention_on_crop_or_invalid_projection(self):
        a = self.frame[0]
        plane = lambda x,y,z:(x,y)
        self.assertIsNone(chain.project(a,(0,25,21,41),plane,lambda xy:True))
        self.assertIsNone(chain.project(a,(11,25,21,41),plane,lambda xy:xy[1]<=40))
        with self.assertRaises(ValueError):
            chain.project(a,(11,25,21,41),lambda u,v,z:(u+1,v),lambda p:True)
        for source in ((1,"x"),(1,"y"),(8,"x")):
            with self.assertRaises(ValueError):
                next(chain.substitute(self.base,[{source:((0,0),)*4}],"vertical"))
