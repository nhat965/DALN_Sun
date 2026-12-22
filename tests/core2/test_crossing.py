"""K12. Phân biệt hai đường nhập tạm, cạnh tranh tên và bằng chứng không đủ."""
from unittest import TestCase
from packages.core2 import crossing as c, witnesses
from packages.core2.geometry import isotropic
from packages.core2.observations import Scope, Sample, Observation
from scripts.core2 import crossing as replay

A,B,X,Y=(1,"7"),(2,"7"),(2,"4"),(1,"3")
S=Scope("s","demo","v1","xy",(1,2),15,asset="synthetic")


def fixture(distance=.72):
    def point(name, x, *tokens):
        return dict(id=name,x=x,y=1.,sources=list(map(list,tokens)))
    ends=[point("L1",0.,A,X),point("L2",distance,B,Y)]
    rows=[ends,[point("L2",.02,A,B)],ends]
    frames=[]
    for t,frame in enumerate(rows):
        data={}
        for o in frame:
            for a,k in o["sources"]:
                x=0. if (a,k) in (A,X) else distance
                item=Sample(a,int(k),k,(2,5,60,130),.7,(x,1.),isotropic(.12),.8)
                data[a,k]=Observation(S,t,item,0,None)
        frames.append(data)
    history=witnesses.History(rows,[dict.fromkeys((A,B,X,Y),0)]*3,15)
    cases,_=c.proposals(rows,history)
    q,=cases
    owners=[{p["id"]:p for p in row} for row in rows]
    fit,reason=c.alternatives(q,rows,owners,frames,15)
    raw=[[[p["x"],p["y"],p["sources"],.25] for p in f] for f in rows]
    return q,rows,raw,fit,owners,frames


class TestCrossing(TestCase):
    def test_rebuild_both_and_keep_logit(self):
        q,rows,raw,fit,_,_=fixture()
        self.assertLess(fit["two"],min(fit["one"]))
        cases=[(q,{False:(fit,None,[-2.,1.])})]
        for arm in ("control","strict"):
            result,logs,_,_=replay.apply(rows,raw,cases,arm,15)
            self.assertEqual((result,logs),(rows,raw))
        result,logs,actions,stats=replay.apply(rows,raw,cases,"bracket",15)
        self.assertEqual(logs[1][0][3:],[0.,-2.,"bracket"])
        self.assertEqual([p["id"] for p in result[1]],["L1","L2"])
        self.assertEqual(stats["applied"],1)
        self.assertEqual(actions[0]["prior"],"L2")
        self.assertEqual(result[0],rows[0])
        self.assertEqual(c.choose(q,"guide",rows[1][0],fit,[-1.,-1.])[1],"support")

    def test_nearby_ambiguous_and_external_anchors(self):
        q,rows,_,fit,owners,data=fixture(.08)
        self.assertEqual(c.choose(q,"guide",rows[1][0],fit,[1.,1.])[1],"one_path")
        self.assertIsNotNone(c.anchors(owners,data,q,True))
        owners[0]["L1"]["sources"]=[[1,"7"]]
        self.assertIsNone(c.anchors(owners,data,q,True))

    def test_reject_single_jump_and_id_collision(self):
        _,rows,*_=fixture()
        change={(1,0):[dict(rows[1][0],x=50.)]}
        self.assertEqual(c.coherent(rows,change,15),set())
        change[1,0]*=2
        with self.assertRaises(ValueError):
            c.coherent(rows,change,15)

    def test_illegal_seed(self):
        q,rows,_,fit,_,data=fixture()
        with self.assertRaises(ValueError):
            c.compare(tuple(data[1].values()),((A,),(A,)),fit["guides"])
