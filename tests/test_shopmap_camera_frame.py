"""M17 · Sàn chữ nhật, vuông, phản chiếu và hướng mơ hồ đều synthetic."""
import unittest
import numpy as np
from packages.shopmap import camera_frame as model


class Canonical(unittest.TestCase):
    def setUp(self):
        self.cameras = [dict(id="B",camera_xyz=[-.2,1.3,2.5]),
                        dict(id="A",camera_xyz=[.9,.7,2.7])]

    def test_bijections_on_asymmetric_input(self):
        points = np.array([[.13,.11,2.],[1.9,.71,1.]])
        for axes in model.ALL:
            mapped = axes.points(points,2.,1.)
            size = axes.size(2.,1.)
            np.testing.assert_allclose(axes.inverse().points(mapped,*size),points,atol=1e-12)
            rect = [.123,.456,2.,.999]
            self.assertEqual(axes.inverse().box(axes.box(rect,2.,1.),*size),rect)

    def test_canonical_input_is_identical_and_area_unchanged(self):
        points = np.array([[.71875,.315,1.2],[.75,.315,1.2]])
        labels = np.array([10,10])
        ids = np.arange(2)
        for width,depth in ((1.5,2.1),(1.5,1.5),(2.1,1.5)):
            all_points = []
            for axes in model.ALL:
                w,h = axes.size(width,depth)
                positions = axes.points(np.array([v["camera_xyz"] for v in self.cameras]),width,depth)
                cameras = [dict(v,camera_xyz=xyz) for v,xyz in zip(self.cameras,positions)]
                cloud = (axes.points(points,width,depth),labels,ids)
                def extract(xyz,labels,src,a,b,step):
                    self.assertAlmostEqual(a*b,width*depth)
                    all_points.append(xyz)
                    return [dict(rect=[0.,0.,a,b])],None,None
                output = model.extract(cloud,w,h,.07,cameras,extract,enabled=True)
                self.assertEqual(output[0]["rect"],[0.,0.,w,h])
            for pt in all_points:
                np.testing.assert_array_equal(pt,all_points[0])

    def test_off_and_ambiguity(self):
        points = np.array([[0.,0.,1.]])
        def extract(xyz,*args):
            self.assertIs(xyz,points)
            return ["ok"],None,None
        self.assertEqual(model.extract((points,None,None),1.,2.,.07,None,extract),["ok"])
        cameras = [dict(id=f"C{i}",camera_xyz=[.5,float(i),2.]) for i in range(2)]
        for invalid in (cameras,[cameras[0]]*2,[]):
            with self.assertRaises(ValueError):
                model.canonical(1.,2.,invalid)

    def test_invalid_source_and_dimensions(self):
        p = np.ones((1,3))
        with self.assertRaises(ValueError):
            model.extract((p,np.array([3]),np.array([2])),1.,2.,.07,self.cameras,None,enabled=True)
        for width in (0.,True,float("nan"),.12345):
            with self.assertRaises(ValueError):
                model.canonical(width,2.,self.cameras)
