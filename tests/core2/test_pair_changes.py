"""D14. Không tính mất nguồn là bằng chứng tách đúng."""
from unittest import TestCase
from scripts.core2.pair_changes import Difference, state, unpack, compare


def groups(*items):
    return unpack([[1.,2.,[[i,"x"] for i in ids],logit] for ids,logit in items])


class TestDifference(TestCase):
    def test_suppression_is_not_separation(self):
        old = groups(([1,2],1),([3,4],1),([5],-1))
        new = groups(([1,2],-1),([3,5],1),([4],1))
        v = {(i,"x"):z for i,z in enumerate("ABCCD",1)}
        d = Difference()
        d.step(old,new,v,{((1,"x"),(2,"x"))})
        self.assertEqual(d.transition["persistent"],{"blocked":1})
        self.assertEqual(d.transition["correct"]["linked-apart"],1)
        self.assertEqual(d.transition["wrong"]["drop1-linked"],1)
        self.assertEqual(d.count["after"],{"fp":1,"fn":1})
        self.assertEqual(d.by_person["A"]["removedFP"],1)
        self.assertEqual(d.by_person["A"]["splitFP"],0)
        self.assertEqual(d.by_person["C"]["splitTP"],1)
        self.assertEqual(d.by_person["D"]["newFP"],1)
        self.assertEqual(d.count["sources"]["lost"],2)
        self.assertEqual(d.count["sources"]["restored"],1)

    def test_missing_sources(self):
        a,b = (1,"x"),(2,"x")
        for logits,expected in [((1,1),"apart"),((1,-1),"drop1"),((-1,-1),"drop2")]:
            item = groups(([1],logits[0]),([2],logits[1]))
            self.assertEqual(state(item,a,b),expected)
        with self.assertRaisesRegex(ValueError,"trùng"):
            groups(([1,2],1),([2],-1))
        with self.assertRaisesRegex(ValueError,"Đổi tập"):
            Difference().step(groups(([1],1)),groups(([2],1)),{a:1,b:2},set())

    def test_compare_rejects_high_drop(self):
        def row(fp,n):
            return dict(association=dict(after=dict(fp=fp,knownKept=n,recall=.8)),
                        metrics=dict(idf1=.73,known_other=1,known_missing=1))
        good = compare(row(10,100),row(9,98))
        self.assertTrue(all(good.values()))
        self.assertFalse(compare(row(10,100),row(8,97))["retain"])
        self.assertFalse(compare(row(10,100),row(10,100))["fp"])
