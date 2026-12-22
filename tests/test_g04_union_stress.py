"""Không làm thay đổi nhánh gốc khi đọc bằng chứng S09."""
from unittest import TestCase
from scripts import g04_union_stress as sweep


class Compare(TestCase):
    def test_protocol_restored_even_on_error(self):
        module = sweep.protocol
        before = (module.T29,module.MODES,module.SCORES,module.score)
        with self.assertRaises(RuntimeError), sweep.contract():
            self.assertEqual(module.T29, sweep.T33)
            self.assertEqual(module.MODES, ("id5_gap","context_union"))
            self.assertIs(module.score,before[-1])
            raise RuntimeError("mô phỏng")
        self.assertEqual((module.T29,module.MODES,module.SCORES,module.score),before)
