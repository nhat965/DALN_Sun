"""K16. Kiểm nhân quả, bất biến và tối ưu."""
from unittest import TestCase

from scripts.core2 import fit_segment as learner, segment_input
from packages.core2 import segment as m,projection
from packages.core2.geometry import PlaneCamera,isotropic
from packages.core2.observations import Scope,Sample,Ledger

np = learner.np


class TestSegment(TestCase):
    def test_derivative_and_fit(self):
        rng = np.random.default_rng(19)
        x = rng.normal(size=(97,4))
        b = rng.normal(size=4)
        d,y = [rng.normal(size=(97,2)) for _ in range(2)]
        def f(beta):
            return learner.objective(beta,x,d,y,.18,1.)
        _,grad = f(b)
        hessian = learner.curvature(b,x,d,y,.18,1.)
        self.assertTrue((np.linalg.eigvalsh(hessian)>0.).all())
        for i,h in enumerate(np.eye(4)*1.e-6):
            np.testing.assert_allclose((f(b+h)[1]-f(b-h)[1])/2.e-6,hessian[:,i],rtol=1e-6,atol=1.e-8)
            self.assertAlmostEqual((f(b+h)[0]-f(b-h)[0])/2.e-6,grad[i],places=6)
        data = rng.normal(size=(97,len(m.SETS["history"])))
        out = learner.fit(np.c_[data,d,d*.67],"mono",.18,1.)
        self.assertAlmostEqual(out["bias"],.67,places=5)

    def sequence(self,ids=(1,2),shift=0.,reverse=False):
        domain = Scope("s","f","c","xy",ids,15,0,"synthetic")
        ledger = Ledger(domain)
        cams = {c:PlaneCamera((shift,0.,3.),(1.,0.,0.,0.,-1.,0.,0.,0.,-1.),(200.,200.,100.,120.))
                for c in ids}
        extractor = m.Extract(domain,cams,.72)
        results = []
        for i in range(4):
            frame,opts = [],[]
            if i!=2:
                for j,c in enumerate(ids):
                    token = str(c)
                    x = .1*j+i*.02+shift
                    a,b = (x,1.),(x+.2,1.)
                    frame.append(Sample(c,0,token,(10.,12.,78.,100.),.97,a,isotropic(.15),.8))
                    opts.append(projection.Hypotheses(c,token,0,projection.SWAP,a,a,b,b))
            if reverse:
                frame.reverse()
                opts.reverse()
            obs = ledger.accept(domain,i,frame)
            features = extractor.step(i,obs,opts,"history")
            results.append([features[c,str(c)] for c in ids] if frame else [])
        return results

    def test_pose_and_order(self):
        a,b = self.sequence(),self.sequence((6,3),7.,True)
        for t in (0,1,3):
            np.testing.assert_allclose(a[t],b[t],atol=1.e-10)
        self.assertEqual(a[0][0][-len(m.HISTORY)],0.)
        self.assertGreater(a[1][0][-len(m.HISTORY)],0.)
        self.assertEqual(a[3][0][-len(m.HISTORY)],0.)

    def test_one_camera_one_vote(self):
        q = projection.Hypotheses(1,"42",0,projection.SWAP,(.5,.5),(1.,2.),(2.,3.),(1.5,1.5))
        item = ((.4,.5),.7,True)
        self.assertEqual(m.multiview(1,q,{2:[item]},.72),m.multiview(1,q,{2:[item]*6,1:[item]},.72))
        w = m.Model("mono",1.5,(0.,)*len(m.MONO))
        self.assertEqual(w.predict([1.]*len(m.MONO)),1.)
        with self.assertRaises(ValueError):
            w.predict([1.])
        with self.assertRaises(ValueError):
            m.point((1.,1.),(2.,2.),-.1)

    def test_no_fit_on_evaluation_recording(self):
        train = "retail0-c"
        target = "63am-retail_3"
        with self.assertRaisesRegex(ValueError,"khóa"):
            segment_input.verify(dict(train=train),target,{},"sha",{train:"sha"},"trainer")
        self.assertNotEqual(segment_input.edge_model.fold(target),train)
