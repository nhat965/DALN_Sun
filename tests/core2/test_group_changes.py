"""Đối chiếu nhóm khi thay một điểm thành hai và đổi chỉ số trong khung."""
import json
from dataclasses import asdict
from unittest import TestCase

from packages.core2 import guarded, lifted
from scripts.core2 import group_changes


def sample():
    def p(gid,*cams):
        return dict(id=gid, x=float(len(cams))*.05,y=0,sources=[[c,"1"] for c in cams])
    state = [p("a",1),p("b",2),p("c",3)]
    joined = [p("a",1,2),p("c",3)]
    return [state,joined,state], [state,state,state]


class TestChanges(TestCase):
    def test_split_does_not_change_other_source(self):
        before, after = sample()
        cfg = lifted.Config()
        delta = json.loads(json.dumps(guarded.transitions(before,after,15,cfg)))
        diff = group_changes.audit(before,after,delta,15,asdict(cfg))
        self.assertEqual((len(diff["added"]),len(diff["removed"])),(4,3))
        self.assertTrue(all(x["owner"]!="c" for values in delta.values() for x in values))
        delta["added"].pop()
        with self.assertRaisesRegex(ValueError,"tập cạnh"):
            group_changes.audit(before,after,delta,15,asdict(cfg))

    def test_modified_centers_or_missing_sources_rejected(self):
        before, after = sample()
        cfg = asdict(lifted.Config())
        wrong = [*after]
        wrong[1] = [*after[1][:-1],dict(after[1][-1],x=2.)]
        with self.assertRaisesRegex(ValueError,"Đổi tâm"):
            group_changes.audit(before,wrong,{},15,cfg)
        wrong[1] = wrong[1][:-1]
        with self.assertRaisesRegex(ValueError,"Mất"):
            group_changes.audit(before,wrong,{},15,cfg)
