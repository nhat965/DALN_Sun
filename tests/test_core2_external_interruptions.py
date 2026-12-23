"""Trường hợp giả lập gãy nguồn, lẫn và đứt liên kết sau mất tín hiệu."""
from unittest import TestCase
from scripts.core2 import transfer_interruptions as run


class InterruptedTest(TestCase):
    def rows(self,*items):
        return [[[k] for k in keys] for keys in items]

    def test_trace_uses_original_detector_index_not_counter(self):
        rows = self.rows("ab","c")
        self.assertEqual(run.origin(rows,[{"b":(2,0),"a":(9,0)},{"c":(0,1)}]),[[9,2],[0]])
        self.assertRaises(ValueError,run.origin,rows,[{"a":(0,0),"b":(0,0)},{"c":(0,0)}])

    def test_visible_denominator_and_absent_source(self):
        clean = [[3,8,7,1,0],[4,2,1,9]]
        ids = [[8,3,7,1,0],[1,4,2]]
        test = self.rows("abcde","cba")
        duel = self.rows("abcde","abc")
        pairs = [(0,1,i,j) for i,j in enumerate([0,1,3,"-","?"])]
        score = run.visual(pairs,clean,ids,test,duel)
        self.assertEqual([score[k] for k in ("visible","missingSource","agrees","wins","ties","losses")],
                         [3,1,2,1,1,0])
        self.assertEqual(score["noTarget"],1)
        self.assertEqual(score["unknown"],1)

    def test_xml_missing_wrong_unmatched_and_no_link(self):
        cases = [dict(t=0,u=1)]
        ref = [set(range(5))]*2
        hits = [{i:i for i in range(5)},{i:i for i in range(4)}]
        rows = self.rows("abcde","aXbYc")
        item = run.labelled(cases,ref,hits,rows)
        self.assertEqual(item,dict(eligible=5,missing=1,same=1,changed=3,wrongLink=1,unmatchedLink=1,broken=1))
        pairs = [(0,1,i,k) for i,k in enumerate((0,2,4,"?","-"))]
        review = run.vote_control(pairs,hits)
        self.assertEqual([review[k] for k in ("correct","wrong","lacksMatch","unknown","noTargetAgrees")],
                         [1,1,1,1,1])

    def test_blinded_order_independent_of_identity(self):
        case = dict(session="demo",case=2,t=0,u=1,left=3,right=2)
        decoded = run.decode([case],{"2":"AB?"},[[4,1,2],[1,2]])
        self.assertEqual({v[2] for v in decoded},{0,1,2})
        self.assertEqual({v[3] for v in decoded},{0,1,"?"})
        self.assertRaises(ValueError,run.decode,[case],{"2":"AB?"},[[1,2],[1,2]])
