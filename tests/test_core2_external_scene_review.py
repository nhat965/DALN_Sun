"""D28. Dữ liệu giả lập, kiểm phân cảnh và phép gộp điểm theo hộp."""
from unittest import TestCase
from scripts.core2 import transfer_scene_review as s


class SceneTest(TestCase):
    def test_complete_partition(self):
        mapping=s.partition({"Afront","Acor","B"},{"A","B"})
        self.assertEqual(mapping["A"],{"Afront","Acor"})
        for scenes in ({"A","Acor","B"},{"A"},{"A","B","C"},set()):
            self.assertRaises(ValueError,s.partition,{"Afront","Acor","B"},scenes)

    def test_micro_not_macro(self):
        base = dict(IDTP=10,IDFP=0,IDFN=0,IDSW=0,eligible=2,same=1,wrongLink=1,missing=0)
        extra = dict(base,IDTP=0,IDFP=90,IDFN=90)
        self.assertAlmostEqual(s.total([base,extra])["IDF1"],.1)
        self.assertRaises(ValueError,s.total,[dict(base,wrongLink=2)])
        self.assertRaises(ValueError,s.total,[])
