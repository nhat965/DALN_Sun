"""K18. Kiểm thử synthetic cho đặc trưng và hai nguồn học."""
from dataclasses import replace
from unittest import TestCase

from scripts.core2 import fit_affinity as fit, affinity_data as io
from packages.core2 import affinity, geometry, observations


def setup():
    scope = observations.Scope("s","a","c","xy",(1,2,3),15,0,"synthetic")
    cams = {i:geometry.PlaneCamera((u,0.,3.),(1.,0.,0.,0.,-1.,0.,0.,0.,-1.),(200.,200.,140.,120.))
            for i,u in enumerate((-.4,.1,.4),1)}
    data = [observations.Sample(i,0,"aa",(110.,60.,140.,130.),.85,(i*.05,.1),geometry.isotropic(.2),.8)
            for i in cams]
    return scope,cams,data


class FeaturesTest(TestCase):
    def test_labels_and_reset(self):
        scope,cams,data = setup()
        ledger = observations.Ledger(scope)
        features = affinity.Features(scope,cams,height=1.7,raster=[280,240],margin=2)
        for t in range(13):
            items = list(data)
            items[0] = replace(items[0],reactivated=(t==9))
            frame = ledger.accept(scope,t,items)
            q = features.step(t,frame,lambda groups,x:[1.]*len(groups))
            self.assertEqual(len(q.features),3)
            p = q.features[(1,"aa"),(2,"aa")]
            self.assertEqual(len(p),len(affinity.SETS["past"]))
            n = affinity.SETS["past"].index("history")
            self.assertEqual(p[n],((t if t<9 else t-9)//3)/5)
        with self.assertRaises(ValueError):
            features.step(t,frame,lambda groups,x:[])
        with self.assertRaises(RuntimeError):
            features.step(t,frame,lambda groups,x:[])

    def test_finite_and_invariant(self):
        scope,cams,data = setup()
        def result(rows,accept):
            features = affinity.Features(scope,cams,height=1.7,raster=[280,240],margin=2)
            observed = observations.Ledger(scope).accept(scope,0,rows)
            return features.step(0,observed,lambda groups,x:[accept]*len(groups))
        self.assertEqual(result(data,1.).features,result(data[::-1],1.).features)
        self.assertFalse(result(data,-1.).features)
        with self.assertRaises(ValueError):
            result(data,float("nan"))
        self.assertFalse(result([],1.).features)

    def test_link_model(self):
        np = fit.np
        rng = np.random.default_rng(74)
        x = rng.normal(size=(400,len(affinity.SETS["past"])))
        y = np.asarray(x[:,0] + rng.normal(size=len(x))>0,dtype=float)
        for tier in affinity.SETS:
            z = fit.fit(x,y,tier)
            self.assertLess(z["norm"],1e-5)
            w = affinity.Model(tier,z["coef"],z["bias"])
            self.assertGreater(w.coef[0],0)
            self.assertTrue(0<w(x[0])<1)
            with self.assertRaises(ValueError):
                w(x[0][:-1])
        with self.assertRaises(ValueError):
            fit.fit(x,y*0,"xy")
        with self.assertRaises(ValueError):
            affinity.Model("xy",(1.,),.2)

    def test_folds(self):
        r0,r1 = io.DEV
        r3 = "63am-retail_3"
        self.assertEqual(io.edge_model.fold(r3),r1)
        records = {r0:dict(trace="p"),r1:dict(trace="q")}
        artifact = dict(train=r0,recording="63am",input="p",spec={},trainer="k",targets={},release=False,
                        same=1,voted=2,eligible=3,
                        models={k:dict(coef=[0.]*len(v),bias=0.) for k,v in affinity.SETS.items()})
        def check(obj,key=r1):
            return io.verify_model(obj,key,records,{},"k",io.runtime.digest({}))
        self.assertEqual(check(artifact)["past"]([1.]*len(affinity.SETS["past"])),.5)
        with self.assertRaises(ValueError):
            check(artifact,r0)
        with self.assertRaises(ValueError):
            check(dict(artifact,recording="64am"))
        with self.assertRaises(ValueError):
            check(dict(artifact,targets={"score":"other"}))
