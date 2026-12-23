"""D20. Tình huống tổng hợp, không đọc ảnh hay nạp CUDA."""
from types import SimpleNamespace
from unittest import TestCase

from scripts.core2 import transfer_projection_audit as check


class ProjectionTest(TestCase):
    def test_singleton_duplicate_versus_uncovered(self):
        keys = [(1,"a"),(1,"b"),(2,"a"),(3,"c"),(2,"z"),(1,"x")]
        votes = dict(zip(keys,("A","B","A","D","Z")))
        items = [dict(sources=[k]) for k in keys[:3]]+[dict(sources=keys[3:5]),dict(sources=keys[5:])]
        result = list(check.attributes(items,{0:"A"},votes,set(keys)))
        self.assertEqual([v[2] for v in result],["agrees","notHit","alreadyHit","mixedFp","noVoteFp"])
        alt = list(check.attributes(items,{1:"A",3:"Z",4:"X"},votes,set(keys)))
        self.assertEqual([v[2] for v in alt],["alreadyHit","different","alreadyHit","mixedTp","noVoteTp"])

    def test_must_keep_individual_sources(self):
        tokens = {(1,"x"),(1,"y")}
        for groups in ([],[[(1,"x")]],[[*tokens]],[[(1,"x")],[(1,"x")],[(1,"y")]]):
            with self.assertRaises(ValueError):
                list(check.attributes([dict(sources=r) for r in groups],{}, {},tokens))

    def test_errors_pre_projection_population(self):
        def obs(b,t,xy):
            return SimpleNamespace(sample=SimpleNamespace(box=(0,t,12,b),xy=xy))
        a,b,c,d = [(1,k) for k in "abcd"]
        frame = {a:obs(358,3,(.3,.4)),b:obs(359,2,None),c:obs(98,10,(1,0)),d:obs(99,2,(0,0))}
        ref = [dict(id=p,x=0,y=0) for p in "ABC"]
        before = {1:{"A":a,"B":b,"C":c}}
        after = {1:{"A":(a,True),"C":(c,False)}}
        stable = {1:{"A":a,"B":b}}
        args = ([frame],[ref],[before],[after],[stable],(1,))
        all_,safe,head,_,foot,_ = check.residuals(*args)
        self.assertEqual((all_["matched"],all_["noBoxProjected"],all_["share"],all_["p50"]),(3,1,.5,.75))
        self.assertEqual((safe["matched"],safe["outside"],safe["share"]),(2,1,1))
        self.assertEqual((head["projected"],foot["outside"],foot["projected"]),(1,1,1))
        self.assertIsNone(check.quantile([],.5))
        after[1]["C"] = a,True
        self.assertRaises(ValueError,check.residuals,*args)
