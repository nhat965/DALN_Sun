"""R16. Ba phản ví dụ về giao cắt và phục hồi. Mọi tọa độ đều giả lập."""
from random import Random
from unittest import TestCase
from packages.core2 import guarded, lifted, crossing, edits, ownership


def point(name, xx, *sources):
    return dict(id=name, x=xx, y=0., sources=[[c,"5"] for c in sources])


def plan(t, item, left, right):
    return guarded.Plan({(t,0): [item]}, dict(start=t,end=t,owners=("a","b"),left=left,right=right))


class TestGuarded(TestCase):
    def test_removing_middle_item_creates_jump(self):
        rows = [[point("a",x,1)] for x in (1.45,.90,1.15,1.70,1.45)]
        rows[0].append(point("b",1.1,2))
        rows[4].append(point("b",1.2,2))
        proposed = plan(2,point("b",1.15,1),0,4)
        # Đối chứng lịch sử K12 và K13.
        self.assertEqual(crossing.coherent(rows,proposed.updates,15),{(2,0)})
        new, logs = guarded.apply(rows,[proposed],15,lifted.Config())
        self.assertEqual(new,rows)
        self.assertEqual(logs[0]["rejected"],"transition")
        self.assertFalse(guarded.transitions(rows,new,15,lifted.Config())["added"])
        wrong = rows[:]
        wrong[2] = proposed.updates[2,0]
        with self.assertRaises(ValueError):
            edits.delta(rows,wrong,15,lifted.Config())
        with self.assertRaises(ValueError):
            guarded.transitions(rows,wrong,15,lifted.Config())

    def test_changing_seed_cuts_episode_on_every_change(self):
        rows = [[point("a",0.,1,3),point("b",.2,2)]]+[[point("a",.2,1,2,3)] for _ in range(3)]
        rows.append(rows[0])
        starts = [{(z,"5"):0 for z in (1,2,3)} for _ in rows]
        data = [dict(tick=t,slot=0,left=0,right=4,owners=("a","b"),prior="a",reason="applied",
                     winner=1,output=[dict(rows[t][0],id="b")],
                     guides=((0.,0.),(.2,0.)),seeds=[[[z,"5"]],[[2,"5"]]])
                for t,z in enumerate((1,3,1),1)]
        self.assertEqual(len(list(ownership.sequences(rows,data))),1)
        logs = guarded.make_plans(rows,data,"stable",starts,.18)
        self.assertEqual([(p.record["start"],p.record["end"]) for p in logs],[(1,1),(2,2),(3,3)])
        data[1]["seeds"] = data[0]["seeds"]
        self.assertEqual(len(guarded.make_plans(rows,data,"stable",starts,.18)),1)
        starts[-1][1,"5"] = 4
        with self.assertRaisesRegex(ValueError,"đổi đoạn"):
            guarded.make_plans(rows,data,"stable",starts,.18)

    def test_changing_another_decisions_anchor(self):
        full = [point("a",0.,1),point("b",.2,2),point("c",.3,3)]
        rows = [full,[full[0],full[2]],[full[0]],full]
        first = plan(1,point("b",0.,1),0,3)
        other = guarded.Plan({(2,0):[point("c",0.,1)]},dict(left=1,right=3,owners=("a","c")))
        for a,b in ((first,other),(other,first)):
            result,logs = guarded.apply(rows,[a,b],15,lifted.Config())
            self.assertEqual(result[1],rows[1])
            self.assertEqual(result[2][0]["id"],"c")
            self.assertEqual(sum(x["rejected"]=="anchor" for x in logs),1)
            result[1][0] = point("b",0.,1)
            with self.assertRaisesRegex(ValueError,"điểm neo"):
                guarded.verify_anchors(rows,result,logs)

    def test_denies_source_substitution(self):
        rows = [[point("a",0.,1),point("b",.2,2)],[point("a",.2,1)],[point("a",0.,1),point("b",.2,2)]]
        with self.assertRaisesRegex(ValueError,"nguồn"):
            guarded.apply(rows,[plan(1,point("b",.2,2),0,2)],15,lifted.Config())

    def test_reject_missing_output_only_for_accepted_proposal(self):
        ends = [point("a",0.,1),point("b",.2,2)]
        rows = [ends]+[[point("a",.2,1,2)] for _ in range(4)]+[ends]
        clocks = [{(1,"5"):0,(2,"5"):0} for _ in rows]
        decisions = [dict(tick=t,slot=0,left=0,right=5,owners=("a","b"),prior="a",reason="applied",
                          guides=((0.,0.),(.2,0.)),winner=1,seeds=[[[1,"5"]],[[2,"5"]]])
                     for t in range(1,5)]
        for mode in ("vacant","stable","owner"):
            with self.assertRaisesRegex(ValueError,"Thiếu đầu ra"):
                guarded.make_plans(rows,decisions,mode,clocks,.18)
        valid = [dict(q,reason="kept_owner",winner=0) for q in decisions]
        self.assertEqual(guarded.make_plans(rows,valid,"owner",clocks,.18),[])
        self.assertEqual(len(guarded.make_plans(rows,valid,"stable",clocks,.18)),1)
        with self.assertRaisesRegex(ValueError,"Không khớp chủ"):
            guarded.make_plans(rows,[dict(valid[0],winner=1)],"stable",clocks,.18)

    def test_reject_wrong_owners_even_if_union_is_identical(self):
        ends = [point("a",0.,1),point("b",.2,2)]
        middle = point("a",.2,1,2,3)
        rows = [ends,[middle],ends]
        clocks = [{(1,"5"):0,(2,"5"):0,(3,"5"):0} for _ in rows]
        reversed_output = [point("b",0.,1,3),point("a",.2,2)]
        q = dict(tick=1,slot=0,left=0,right=2,owners=("a","b"),prior="a",reason="applied",
                 output=reversed_output,flags=[0,1,0],seeds=[[[1,"5"]],[[2,"5"]]])
        for mode in guarded.SPLITS:
            with self.assertRaisesRegex(ValueError,"sai chủ"):
                guarded.make_plans(rows,[q],mode,clocks,.18)
        proposal = guarded.Plan({(1,0):reversed_output},
                               dict(q,seeds=(((1,"5",0),),((2,"5",0),))))
        with self.assertRaisesRegex(ValueError,"sai chủ"):
            guarded.apply(rows,[proposal],15,lifted.Config())
        q["output"] = [point("a",0.,1),point("b",.2,2,3)]
        with self.assertRaisesRegex(ValueError,"cờ chia"):
            guarded.make_plans(rows,[q],"strict",clocks,.18)
        q["flags"] = [0,1,1]
        self.assertEqual(len(guarded.make_plans(rows,[q],"strict",clocks,.18)),1)

    def test_many_departures_agree_with_edge_set_difference(self):
        random = Random(42)
        cfg = lifted.Config()
        for _ in range(100):
            frame = [point("a",.2,1),point("b",.4,2)]
            rows = [frame]+[[point("a",random.random()*2,1)] for _ in range(10)]+[frame]
            proposals = [plan(t,dict(rows[t][0],id="b"),0,11) for t in range(1,11) if random.random()<.5]
            new,_ = guarded.apply(rows,proposals,15,cfg)
            x,y = edits.delta(rows,new,15,cfg),guarded.transitions(rows,new,15,cfg)
            for kind in ("added","removed"):
                self.assertEqual(len(x[kind]),len(y[kind]))
