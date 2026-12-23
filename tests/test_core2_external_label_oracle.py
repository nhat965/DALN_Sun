"""D23. Giữ mã nhãn tách khỏi bộ gán."""
from types import SimpleNamespace
from unittest import TestCase

from scripts.core2 import transfer_label_oracle as study


class OracleTest(TestCase):
    def test_reference_order_and_names_never_leak(self):
        x,y,z = (1,"7"),(2,"7"),(1,"8")
        a = {x:"one",y:"one",z:"two"}
        b = {z:"first",y:"last",x:"last"}
        self.assertEqual(study.perfect(a),[(x,y),(z,)])
        self.assertEqual(study.perfect(a),study.perfect(b))
        self.assertRaises(ValueError,study.perfect,{x:"p",z:"p"})
        stats = study.tally([(x,),(y,z)],a)
        self.assertEqual(stats,dict(covered=2,mixed=1,split=1,groups=2,sources=3))
        self.assertRaises(ValueError,study.tally,[(x,y)],a)
        self.assertRaises(ValueError,study.tally,[(x,y),(y,z)],a)

    def test_same_local_id_in_two_cameras_not_sufficient(self):
        x,y = (1,"7"),(2,"7")
        target = SimpleNamespace(sample=SimpleNamespace(xy=(.1,.2)))
        row = {x:target,y:target}
        votes = {1:{"a":(x,True)},2:{"b":(y,False)}}
        self.assertEqual(study.subset(row,votes,True),({x:target},{x:"a"}))
        self.assertEqual(study.perfect(study.subset(row,votes,False)[1]),[(x,),(y,)])
        self.assertRaises(ValueError,study.subset,row,{1:{"a":(y,True)}},False)
        self.assertEqual(study.tally([],{}),dict(mixed=0,split=0,covered=0,groups=0,sources=0))
