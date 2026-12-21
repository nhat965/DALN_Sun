"""S02 · Kiểm tra tính bất biến và từ chối qua phản ví dụ synthetic."""
from copy import deepcopy
import unittest
from packages.identity import namespace_handoff as method


def sample():
    local={1:[],2:[]}
    for t in range(4):
        for c in local:
            local[c].append([[f"{k}:{int(c==1 and t>=2)}",x,10,x+40,120,.8]
                             for k,x in enumerate([3,80,160])])
    frames=[[dict(id=f"g{k}",x=float(k),y=0.,
                  sources=[[c,local[c][t][k][0]] for c in local]) for k in range(3)] for t in range(4)]
    return frames,local


class Handoff(unittest.TestCase):
    def test_order_and_reference(self):
        frames,local=sample()
        saved=deepcopy(frames)
        self.assertIs(method.repair(frames,local,15)[0],frames)
        local[1][2].reverse()
        for mode in ("strict","subset"):
            out,log=method.repair(frames,local,15,mode=mode)
            self.assertEqual(len(log),3)
            self.assertTrue(all(e["t"]==2 and e["camera"]==1 for e in log))
            self.assertEqual(out,[saved[0]]*4)
            self.assertEqual(frames,saved)

    def test_ambiguous(self):
        frames,local=sample()
        local[1][2][1][1:5]=local[1][2][0][1:5]
        for mode in ("strict","subset"):
            self.assertEqual(method.repair(frames,local,15,mode=mode),(frames,[]))

    def test_refuse_unmatched(self):
        frames,local=sample()
        local[1][2][2][1:5]=[400,10,440,120]
        self.assertFalse(method.repair(frames,local,15,mode="strict")[1])
        _,log=method.repair(frames,local,15,mode="subset")
        self.assertEqual(len(log),2)
        self.assertFalse(log[0]["complete"])

    def test_silent_key_returns(self):
        frames,local=sample()
        for t in (0,3):
            local[1][t].append(["z",350,20,380,125,.45])
        self.assertFalse(method.repair(frames,local,15,mode="subset")[1])

    def test_chain(self):
        frames,local=sample()
        for j,box in enumerate(local[1][3]):
            box[0]=f"new{j}"
            frames[3][j]["sources"][0][1]=box[0]
        self.assertFalse(method.repair(frames,local,15,mode="subset")[1])

    def test_swap_despite_perfect_boxes(self):
        frames,local=sample()
        for row in frames[2:]:
            row[0]["sources"][1],row[1]["sources"][1]=row[1]["sources"][1],row[0]["sources"][1]
        for mode in ("strict","subset"):
            self.assertFalse(method.repair(frames,local,15,mode=mode)[1])

    def test_change_all_keys_or_no_other_view(self):
        for alone in (False,True):
            frames,local=sample()
            for t,row in enumerate(frames):
                for i,p in enumerate(row):
                    if alone:
                        p["sources"].pop()
                    elif t>=2:
                        local[2][t][i][0]+="new"
                        p["sources"][1][1]+="new"
            for mode in ("strict","subset"):
                self.assertFalse(method.repair(frames,local,15,mode=mode)[1])

    def test_partial_change_of_actor(self):
        frames,local=sample()
        for t in (2,3):
            local[2][t][0][0]="changed"
            frames[t][0]["sources"][1][1]="changed"
        self.assertFalse(method.repair(frames,local,15,mode="strict")[1])
        _,events=method.repair(frames,local,15,mode="subset")
        self.assertEqual({e["old"] for e in events},{"1:0","2:0"})

    def test_consistency_checks(self):
        for mutation in ("missing","duplicate","length"):
            frames,local=sample()
            if mutation=="missing":
                local[1][2].pop()
            elif mutation=="duplicate":
                local[1][2].append(local[1][2][0])
            else:
                local[1].pop()
            with self.assertRaises(ValueError):
                method.repair(frames,local,15,mode="subset")

    def test_three_namespaces_without_equivalent_box(self):
        frames,local=sample()
        local[1][2][0][2]=float("nan")
        self.assertFalse(method.repair(frames,local,15,mode="subset")[1])
