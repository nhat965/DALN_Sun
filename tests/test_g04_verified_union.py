"""Cùng sự kiện, ghi chồng và hai phía độc lập trên dữ liệu synthetic."""
from unittest import TestCase
from packages.identity import verified_union as model


def event(t=0,origin=0,target=1,proof=1):
    return dict(t=t,origin=origin,moves=[dict(source=[origin+1,"a"],target=target,
                left=t,right=t,supportTicks=[proof])])


class Union(TestCase):
    def setUp(self):
        self.rows = [[dict(id=f"p{i}",sources=[[i+1,"a"]],x=.2,y=.1) for i in range(4)] for _ in range(3)]

    def test_same_signature_not_applied_twice(self):
        rows, log = model.merge(self.rows,[event()],[event(proof=2)],enabled=True)
        self.assertEqual(len(rows[0]),3)
        self.assertEqual(len(log),1)
        self.assertEqual(log[0]["moves"][0]["supportTicks"],[1,2])

    def test_any_conflict_excludes_entire_addition(self):
        for more in ([event(),event(1)], [event(target=2)], [event(1,target=2)]):
            _, log = model.merge(self.rows,[event()],more,enabled=True)
            self.assertEqual(log,[event()])

    def test_disjoint_events_and_off(self):
        self.assertIs(model.merge(self.rows,None,None)[0],self.rows)
        rows, log = model.merge(self.rows,[event()],[event(origin=2,target=3)],enabled=True)
        self.assertEqual(len(log),2)
        self.assertEqual(len(rows[0]),2)
        self.assertEqual(len(self.rows[0]),4)
