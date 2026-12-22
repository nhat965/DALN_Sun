"""R24. Chặn cấu hình chưa đầy đủ và phép sửa tăng đổi ID."""
from unittest import TestCase
from scripts.core2 import admission, pair_proof, gate


class AdmissionTest(TestCase):
    def test_partial_or_pilot(self):
        cfg = dict(modes=dict(arm={}),release=False,algorithm="core2")
        all_sessions = {k:dict(files=dict(arm={})) for k in gate.REFERENCES}
        def trial(data, sessions=all_sessions):
            return admission.full(dict(config=data,index=sessions),"core2")
        trial(cfg)
        for delta in (dict(pilot=True),dict(pilot=0),dict(oracle=True),dict(modes={}),dict(release=True)):
            with self.assertRaises(ValueError):
                trial(dict(cfg,**delta))
        with self.assertRaises(ValueError):
            trial(cfg,{gate.R1:all_sessions[gate.R1]})
        with self.assertRaises(ValueError):
            trial(cfg,dict(all_sessions,extra=all_sessions[gate.R1]))

    def test_wrong_exchange_design(self):
        from scripts.core2 import exchange_replay
        cfg = exchange_replay.config()
        trial = dict(config=cfg,index={k:dict(files={m:{} for m in cfg["modes"]},input="",meta={},fit="")
                                       for k in gate.REFERENCES})
        admission.full(trial,"core2")
        for old in ("change","fits","affinity","exchange"):
            with self.assertRaises(ValueError):
                admission.full(dict(trial,config={**cfg,old:None}),"core2")

    def test_no_claim_on_extra_switches(self):
        def row(fp,events):
            return dict(metrics=dict(idf1=.7,switches=events,known_missing=10,known_other=5),
                        association=dict(after=dict(fp=fp,knownKept=100,recall=.85)))
        good,regression = row(90,12),row(90,22)
        base = row(100,12)
        retained = pair_proof.check_sources(dict(wasKept=100,keptVoted=100,voted=100,lost=0,restored=0))
        frame = dict(other=5,missing=8)
        checks = dict(before=frame,after=frame,anyWorse=0)
        raw = pair_proof.diff.compare(base,good)
        self.assertTrue(pair_proof.decide(base,good,raw,retained,checks)["passed"])
        wrong = pair_proof.decide(base,regression,raw,retained,checks)
        self.assertFalse(wrong["passed"])
        self.assertFalse(wrong["gates"]["switches"])
        self.assertFalse(pair_proof.decide(base,good,raw,retained,dict(checks,anyWorse=1))["passed"])
        with self.assertRaises(ValueError):
            pair_proof.decide(base,good,dict(raw,fp=False),retained,checks)
