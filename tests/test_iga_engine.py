import unittest
from packages.iga.engine import track, Config
from packages.iga.contracts import Observation


def point(i,t,x=0,local="L",q=.9):
    return Observation(str(i),"s","a",0,t,(x,0,x+20,60),q,local=local)


class Engine(unittest.TestCase):
    def test_contested_component_cannot_block_distant_path(self):
        rows=[point(i,t) for i,t in enumerate([0,.04,.08,.6,.64,.68])]
        rows.extend(point(i+6,t,200) for i,t in enumerate([.6,.64,.68]))
        run=track(rows,config=Config(cap=1))
        self.assertTrue({"6","7","8"} <= run.final)
        self.assertFalse({"3","4","5"} & run.final)

    def test_interruption_keeps_provisional_token(self):
        rows=[point(i,i*.04,q=.2 if i==1 else .8) for i in range(4)]
        result=track(rows)
        self.assertNotIn("1",result.final)
        unresolved=[e for e in result.events if e['status']=='unresolved']
        self.assertEqual(unresolved[0]['token'],result.tokens["0"])

    def test_gap_epoch_and_local(self):
        for gap in (.2,.6,2,5,10):
            rows = [point(i,t,local=str(i)) for i,t in enumerate([0,.04,.08,.08+gap,.12+gap,.16+gap])]
            result = track(rows)
            self.assertEqual(len(result.tokens),6)
            self.assertEqual(len([e for e in result.events if e["status"]=="provisional"]),6)
            self.assertEqual(result.tokens["0"]==result.tokens["5"], gap<=2)

    def test_conflicts_survive_prefix(self):
        rows=[point(i,t) for i,t in enumerate([0,.04,.08,.6,.64,.68,1.2,1.24,1.28])]
        result=track(rows,cannot=[("0","8")])
        self.assertNotEqual(result.tokens["0"],result.tokens["8"])
        self.assertEqual(result.tokens["0"],result.tokens["3"])

    def test_ambiguous_and_timeout(self):
        rows=[point(i,t) for i,t in enumerate([0,.04,.08,.6,.64,.68])]
        for cfg in (Config(timeout_s=0),Config(cap=1)):
            outcome=track(rows,config=cfg)
            self.assertFalse(outcome.final & {"3","4","5"})
            if cfg.timeout_s==0:
                self.assertFalse(outcome.final)
        twin=rows[:3]+[point(i+10,t) for i,t in enumerate([0,.04,.08])]
        ambiguous=track(twin)
        self.assertFalse(ambiguous.final)
        self.assertNotEqual(ambiguous.tokens["0"],ambiguous.tokens["10"])

    def test_new_session_resets(self):
        self.assertFalse(track([point(1,1)]).final)
        self.assertFalse(track([point(i,i*.04,q=.1) for i in range(6)]).final)
