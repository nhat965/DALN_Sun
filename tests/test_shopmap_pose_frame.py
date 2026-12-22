"""Góc nhìn synthetic có tên đổi, mặt bằng vuông và bố trí đối xứng."""
from unittest import TestCase
import numpy as np

from packages.shopmap import pose_frame as model


class PoseFrame(TestCase):
    def test_renaming_and_mirroring_do_not_change_cloud(self):
        locations = np.array([[.1,.3,.5],[.45,.54,.6],[.4,.55,.4]])
        for mode in ("ordered","centroid"):
            results = []
            for i,ax in enumerate(model.axes.ALL):
                centers = ax.points(locations,1.,1.)
                cams = [dict(id=str((j+i)%3),camera_xyz=p) for j,p in enumerate(centers)]
                orientation = model.choose(1.,1.,list(reversed(cams)),mode=mode)
                self.assertIsNotNone(orientation)
                results.append(orientation.points(centers,1.,1.))
            for result in results:
                np.testing.assert_allclose(result,results[0])

    def test_removed_camera_preserves_owning_view(self):
        from scripts.shopmap_pose_study import source_names
        remaining = [dict(id="C2"),dict(id="C5"),dict(id="C6")]
        self.assertEqual(source_names(["C1","C3"],remaining),["C2","C6"])
        for names in (["C4"],["C1","C1"],[]):
            with self.assertRaises(ValueError):
                source_names(names,remaining)

    def test_refuse_symmetry_and_invalid_names(self):
        cams = [dict(id=str(i),camera_xyz=[i,.5,1.]) for i in (0,1)]
        for mode in ("ordered","centroid"):
            self.assertIsNone(model.choose(1.,1.,cams,mode=mode))
            with self.assertRaises(ValueError):
                model.choose(1.,1.,[cams[0]]*2,mode=mode)
        self.assertIsNone(model.choose(None,None,None))
