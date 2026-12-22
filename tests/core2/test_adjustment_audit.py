"""D13. Tách đổi điểm đáy, mạng hiệu chỉnh và trường hợp hòa."""
from types import SimpleNamespace
from unittest import TestCase
from scripts.core2 import adjustment_audit as d


class AdjustmentTests(TestCase):
    def test_isolate_change_at_two_steps(self):
        obj = d.Stats()
        cam = SimpleNamespace(center=(0.,0.,3.))
        def classify(positions):
            return obj.add([(p,0.) for p in positions],"inferred_head",cam,(2.,0.),(1.,0.))
        self.assertEqual(classify((2,1,1.1)),"100")
        self.assertEqual(classify((2,1.1,1.9)),"101")
        self.assertEqual(classify((1.8,1.5,1.3)),"1=0")
        stats = obj.result()
        self.assertEqual(stats["count"]["n"],3)
        self.assertEqual(stats["errors"]["foot_radial"]["p50"],0.)

    def test_joint_both_must_agree(self):
        self.assertEqual(d.compose("100","111"),"100")
        self.assertEqual(d.compose("=0=","0=1"),"00=")
        with self.assertRaisesRegex(ValueError,"Thiếu"):
            d.compose("100","10")
