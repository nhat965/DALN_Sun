"""K17. Một thay đổi tại một tầng, hai đối chứng và phản ví dụ R20."""
from dataclasses import replace
from itertools import product
from unittest import TestCase

from scripts.core2 import factorial, stage_run
from packages.core2 import stages, projection, observations, geometry, guidance, pipeline


def fixture():
    scope = observations.Scope("s","a","c","xy",(1,2),15,0,"synthetic")
    batch = [observations.Sample(i,0,"a",(0.,1.,4.,6.),.95,(.1*i,0.),geometry.isotropic(.2),.8)
             for i in (1,2)]
    batch.append(observations.Sample(1,1,"b",(5.,1.,9.,6.),.8,None,None,0.))
    frame = observations.Ledger(scope).accept(scope,0,batch)
    p = (2.4,0.)
    first = projection.Hypotheses(1,"a",0,"foot",batch[0].xy,batch[0].xy,batch[0].xy,batch[0].xy)
    second = projection.Hypotheses(2,"a",0,projection.SWAP,batch[1].xy,batch[1].xy,p,batch[1].xy)
    outside = projection.Hypotheses(1,"b",1,"outside",None,None,None,None)
    choices = (first,second,outside)
    other = projection.apply_frame(frame,choices,"targeted")
    return scope,frame,choices,other,{(2,"a"):1.}


class TestStages(TestCase):
    def test_all_routes(self):
        scope, frame, choices, alt, weights = fixture()
        def support(groups, input_data):
            expected = alt if route.support else frame
            self.assertEqual(input_data, expected)
            by_key = {o.sample.token:o for o in expected}
            for group in groups:
                self.assertEqual(group.members, tuple(by_key[k] for k in group.sources))
            return [.5 if g.xy[0] < .8 else -.5 for g in groups]
        marks, files = {}, {}
        design = set()
        for name, route in stages.ROUTES.items():
            g,s,f = route.grouping, route.support, route.fusion
            design.add((g,s,f))
            value, out = stages.Pipeline(scope,route,support).step(
                0,frame,choices,frame if name=="control" else alt,{} if name=="control" else weights)
            self.assertEqual(value, alt if f else frame)
            self.assertEqual(len(out.groups), 2 if g else 1)
            self.assertEqual(len(out.decisions), 2 if g and not s else 0 if s and not g else 1)
            self.assertEqual(out.groups[-1].members[-1], value[1])
            self.assertIn((value[-1], "outside"),out.deferred)
            if name in ("control","views"):
                ref = pipeline.Pipeline(scope,guidance.Guidance(False,False,False),support).step(0,value)
                self.assertEqual(out,ref)
            marks[name] = stage_run.summarize_stages([stage_run.capture(out)])
            files[name+"_offline"] = {}
            files[name+"_live"] = dict(position="p")
        self.assertEqual(design,set(product((True,False),repeat=3)))
        self.assertEqual(len(design),len(stages.ROUTES))
        stage_run.compare_arms(files,marks)
        for name,component in (("center","support"),("filter","grouping"),("filter","fusion")):
            with self.assertRaises(ValueError):
                stage_run.compare_arms(files,{**marks,name:{**marks[name],component:"bad"}})
        files["edges_live"]["position"] = "other"
        with self.assertRaises(ValueError):
            stage_run.compare_arms(files,marks)

    def test_integrity_before_fusion(self):
        scope, frame, choices, alt, w = fixture()
        stages.verify(frame, choices, alt, w, active=True)
        for x in (0,False,1.01,-.1,None):
            with self.assertRaises(ValueError):
                stages.verify(frame, choices, alt, {(2,"a"):x}, active=True)
        for change in (dict(start=5),dict(frame=7),dict(sample=replace(alt[1].sample,score=.7))):
            wrong = (alt[0],replace(alt[1],**change),alt[2])
            with self.assertRaises(ValueError):
                stages.verify(frame, choices, wrong, w, active=True)
        with self.assertRaises(ValueError):
            stages.verify(frame,choices,alt,w,active=False)
        with self.assertRaises(ValueError):
            stages.Route(1)
        engine = stages.Pipeline(scope,stages.ROUTES["views"],lambda *args:[])
        with self.assertRaises(ValueError):
            engine.step(0,frame,choices,alt,w)
        with self.assertRaises(RuntimeError):
            engine.step(0,frame,choices,alt,w)

    def test_crossing_support_cannot_see_the_wrong_coordinates(self):
        scope, frame, *unused = fixture()
        ledger = observations.Ledger(scope)
        received = []
        def filter_step(groups, data):
            received.append(tuple(o.sample.xy for o in data))
            return [1.]*len(groups)
        engine = stages.Pipeline(scope, stages.ROUTES["edges_center"], filter_step)
        expected = []
        for t in range(5):
            u, v = (t*.2, 0.), (.8-t*.2, 0.)
            local = ledger.accept(scope, t, [replace(frame[0].sample,xy=u),replace(frame[1].sample,xy=v)])
            expected.append((u,v))
            proposals = tuple(projection.Hypotheses(o.sample.camera,"a",0,projection.SWAP,
                              o.sample.xy,o.sample.xy,(o.sample.xy[0]+.1,.2),o.sample.xy) for o in local)
            alt = projection.apply_frame(local,proposals,"targeted")
            batch, decision = engine.step(t,local,proposals,alt,{(1,"a"):1.,(2,"a"):1.})
            self.assertEqual(batch,alt)
            self.assertEqual(len({p.gid for p in decision.decisions}),len(decision.decisions))
        self.assertEqual(received,expected)

    def test_complete_before_seal(self):
        keys = list(factorial.source.RECORDS)
        modes = ["control","views"]+sorted(set(stages.ROUTES)-{"control","views"})
        factorial.require_design(keys,modes)
        for k,m in ((keys[:2],modes),(keys,modes[:2]),(keys,modes[:-1])):
            with self.assertRaises(ValueError):
                factorial.require_design(k,m)
        files, records = {}, {}
        for name, route in stages.ROUTES.items():
            records[name] = dict(interpolated=5*int(name!="control"),changed=4*int(name!="control"),
                                 grouping=4*route.grouping, support=4*route.support, fusion=4*route.fusion)
            for suffix in ("live","offline"):
                files[name+"_"+suffix] = dict(counts=dict(changedXY=4*route.fusion))
        stage_run.validate_activity(files,records,5)
        records["filter"]["support"] = 0
        with self.assertRaises(ValueError):
            stage_run.validate_activity(files,records,5)

    def test_records_do_not_replace_point_counts(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from unittest.mock import patch
        scope, frame, choices, alt, w = fixture()
        class Transform:
            applied = 1
            pending = 0, w
            frames = 0
            def step(self, *args):
                return alt
            def record(self, *args):
                self.frames += 1
                self.pending = None

        with TemporaryDirectory() as tmp, patch.object(stage_run.chain,"refine") as refine:
            transitions = dict(added=[],removed=[])
            refine.side_effect = lambda rows,*args:(rows,[],transitions,{},dict(total=0))
            for name in ("filter","views"):
                engine = stages.Pipeline(scope,stages.ROUTES[name],lambda v,f:[1.]*len(v))
                files,_,_,counts = stage_run.replay(Path(tmp),name,scope,dict(frames=1,meta={}),
                                                    [(frame, choices)],None,Transform(),engine)
                self.assertIs(type(counts["changed"]),int)
                self.assertEqual(counts["changed"],1)
                self.assertEqual(counts["fusion"],int(name=="views"))
                label = name+"_offline"
                self.assertEqual(stage_run.runtime.verify(Path(tmp)/(label+"-transitions.json"),
                                                         files[label]["transitions"]),transitions)

    def test_dual_anchors(self):
        factorial.valid(["retail0-c"],["control","views"])
        for arms in ([],["control"],["views","control"],["control","views","views"]):
            with self.assertRaises(ValueError):
                factorial.valid(["retail0-c"],arms)
        data = dict(views_live=dict(prediction="x"),views_offline=dict(prediction="y"))
        factorial.check_control("views",data,data)
        with self.assertRaises(ValueError):
            factorial.check_control("views",dict(data,views_offline=dict(prediction="bad")),data)
