"""K11. Không dùng định danh, ngưỡng riêng camera hoặc GT để chứng thực ứng viên."""
from dataclasses import replace
from unittest import TestCase
from packages.core2 import corroboration as check
from packages.core2.geometry import PlaneCamera, isotropic
from packages.core2.observations import Observation, Scope, Sample

CAM = PlaneCamera((0, -5, 2), (1, 0, 0, 0, 0, 1, 0, -1, 0), (200, 200, 200, 150))
RULE = check.Rule((400, 300), 3)
SCOPE = Scope("synthetic", "scene-a", "a", "xy", (1,2), 15, asset="synthetic")


def sequence():
    frames = []
    for t in range(7):
        d = (t-3)*4
        obs = Sample(1, 0, "7", (180+d, 162, 220+d, 230), .8, (d/40, 0), isotropic(.2), 1)
        frames.append({(c, "7"): Observation(SCOPE, t, replace(obs, camera=c), 0, None) for c in (1, 2)})
    return frames


class TestCorroboration(TestCase):
    def test_axial_support_and_no_projection(self):
        def case(box, xy=(0,0)):
            return check.axis(CAM, xy, box, RULE)["reason"]
        self.assertIsNone(case((180, 162, 220, 230)))
        self.assertEqual(case((130, 162, 270, 230)), "width")
        self.assertEqual(case((150, 162, 190, 230)), "lateral")
        self.assertEqual(case((180, 170, 220, 180)), "vertical")
        self.assertEqual(case((180, 162, 220, 230), (0,-6)), "behind")
        self.assertEqual(case((480, 162, 510, 230)), "outside")
        with self.assertRaises(ValueError):
            case((0,0,0,10))

    def test_motion_requires_same_segment_and_scope(self):
        frames = sequence()
        token = (1,"7")
        motion = lambda: check.moving(CAM, frames[3][token], 3, frames, 15, RULE)
        self.assertTrue(motion()["ok"])
        frames[6][token] = replace(frames[6][token], start=6)
        self.assertEqual(motion()["reason"], "short")
        frames[6][token] = replace(frames[6][token], start=0, scope=replace(SCOPE, session="other"))
        self.assertEqual(motion()["reason"], "short")
        frames[:] = sequence()
        for f in frames:
            s = f[token].sample
            f[token] = replace(f[token], sample=replace(s, xy=(-s.xy[0],0)))
        self.assertEqual(motion()["reason"], "direction")

    def test_independent_camera_not_another_number(self):
        frames = sequence()
        item = dict(id="S1", guide=(0., 0.), witnesses=[[2,4,"S1"]])
        owners = [{"S1":dict(sources=[[1,"7"],[2,"7"]])} for _ in frames]
        judge = lambda: check.evaluate(3, [[1,"7"]], item, owners, frames, {1:CAM}, 15, RULE)
        ok = judge()
        self.assertTrue(ok["axis"] and ok["motion"] and ok["external"])
        self.assertEqual(ok["sources"][0]["continuous"], 1)
        owners[2]["S1"]["sources"].pop()
        self.assertFalse(judge()["external"])
        frames[4][1,"7"] = replace(frames[4][1,"7"], start=4)
        with self.assertRaisesRegex(ValueError, "Thay đoạn"):
            judge()

    def test_ablation(self):
        for x in (True, False):
            for g in (True, False):
                for m in (True, False):
                    gates = dict(external=x, axis=g, motion=m)
                    self.assertEqual([check.permit(mode, gates) for mode in check.MODES],
                                     [False, True, x, g, g and x, g and m, g and (x or m)])
