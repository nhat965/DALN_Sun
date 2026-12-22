"""Bằng chứng tổng hợp, không cần dataset để chạy."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts import export_overnight_evidence as export


class Evidence(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        self.folder = self.path/"synthetic"
        self.folder.mkdir()

    def make_trial(self):
        pred = self.folder/"id5.json"
        log = self.folder/"events.json"
        pred.write_bytes(b"[]")
        log.write_bytes(b"{}")
        self.seal = self.path/"seal.json"
        files = {"id5":export.digest(pred)}
        self.seal.write_text(json.dumps(dict(index=dict(synthetic=dict(files=files,log=export.digest(log))))))
        self.metrics = self.path/"metrics.json"
        m = dict(idf1=.25, duplicateTicks=5)
        self.metrics.write_text(json.dumps(dict(seal=export.digest(self.seal),control="id5",
                                                results=dict(synthetic=dict(id5=m)))))
        return pred,log

    def test_control_and_duplicate_delta(self):
        self.make_trial()
        result, = export.tracking(self.metrics,{})
        self.assertEqual(result["decision"],"đối chứng")
        self.assertEqual(result["duplicateDelta"],0)
        self.assertEqual(result["spatial_idf1"],.25)
        self.assertIsNone(result["gapAdded"])

    def test_predictions_events_and_seal_are_checked(self):
        pred,log = self.make_trial()
        for p in (pred,log,self.seal):
            raw = p.read_bytes()
            p.write_bytes(raw+b" ")
            with self.assertRaises(ValueError):
                list(export.tracking(self.metrics,{}))
            p.write_bytes(raw)

    def test_compressed_files_and_paths(self):
        path = self.folder/"0.zlib"
        path.write_bytes(b"test")
        spec=dict(index=dict(synthetic=dict(files=[export.digest(path)])))
        self.assertEqual(export.verify_files(self.path,spec),{"synthetic"})
        path.write_bytes(b"other")
        with self.assertRaises(ValueError):
            export.verify_files(self.path,spec)
        with self.assertRaises(ValueError):
            export.verify_files(self.path,dict(index={"../test":{}}))

    def test_restoration_is_not_evidence_of_idtp_gain(self):
        natural = dict(idsSHA256="aa",idtp=100,issues=["fixedIDTP"])
        off = dict(idsSHA256="bb",idtp=101,issues=[])
        trials = [dict(arms=dict(off=off,repair=natural)),dict(arms=dict(off=natural,repair=natural))]
        counts = export.restoration_counts(dict(natural=natural,trials=trials),"repair")
        self.assertEqual(counts,dict(restoredNegative=1,restoredIDTPDown=1))

    def test_missing_window_phase_is_not_a_completed_sweep(self):
        from scripts import g04_phase_sweep as sweep
        with patch.object(sweep,"reference",return_value=({},{})), \
                patch.object(sweep,"completed",return_value={i:{} for i in range(1,14)}):
            with self.assertRaisesRegex(ValueError,"S06"):
                list(export.phase_rows(self.path,None))

    def test_grid_counterexample_and_incomplete_rotations(self):
        d=dict(release=False,experiment="M16",results=dict(case=dict(control=[1,0,1,0])))
        r,=export.orientation_rows("M16",{},d)
        self.assertEqual((r["value"],r["n"],r["input"]),(1,4,"synthetic"))
        q=dict(release=False,experiment="M17",scaleVerified=False,status="MAP_ONLY",results=[])
        with self.assertRaises(ValueError):
            list(export.orientation_rows("M17",{},q))

    def test_explicit_parent_when_group_has_multiple_controls(self):
        self.make_trial()
        doc=export.read(self.metrics)
        doc.pop("control")
        methods=doc["results"]["synthetic"]
        methods["duel"]=dict(idf1=.1,duplicateTicks=10)
        methods["id5_gap"]=dict(idf1=.3,duplicateTicks=4)
        methods["id5_gap_flank"]=dict(idf1=.3,duplicateTicks=3)
        self.metrics.write_text(json.dumps(doc))
        row=list(export.tracking(self.metrics,{}))[-1]
        self.assertEqual((row["control"],row["duplicateDelta"]),("id5_gap",-1))

    def test_incomplete_timing_not_verified(self):
        plan=dict(offline=True,training=False,release=False,keys=list("abcd"),order=["context"]*63)
        (self.path/"plan.json").write_text(json.dumps(plan))
        (self.path/"verified.json").write_text(json.dumps(dict(release=False,files={})))
        with self.assertRaisesRegex(ValueError,"Thiếu"):
            list(export.latency_rows(self.path,{}))

    def test_refused_orientations_do_not_count_as_measurements(self):
        (self.path/"objects.json").write_text(json.dumps(dict(frameId="a")))
        d=dict(site="Site03",status="MAP_ONLY",scaleVerified=False,physicalAccuracy=None,
               release=False,experiment="M19",frameId="a",synthetic=[],
               perturbed={"1":dict(trials=8,noisyAbstentions=2,comparable=6,flipped=0)})
        p=self.path/"M19-audit.json"
        p.write_text(json.dumps(d))
        first,second=export.frame_rows(self.path,"M19",{})
        self.assertEqual((first["n"],second["n"]),(6,8))
        d["perturbed"]["1"]["comparable"]=8
        p.write_text(json.dumps(d))
        with self.assertRaisesRegex(ValueError,"M19"):
            list(export.frame_rows(self.path,"M19",{}))

    def test_flow_totals_and_input_integrity(self):
        cam = self.folder/"C1.jsonl"
        cam.write_bytes(b"{}")
        seal = self.path/"seal.json"
        spec = dict(policy=dict(release=False),index={"synthetic":dict(files={"1":export.digest(cam)})})
        seal.write_text(json.dumps(spec))
        counts = dict(eligible=3, good=1, miss=2, candidates=3, bad=1, unknown=1)
        data = dict(release=False,seal=export.digest(seal),results={"synthetic":{"1":{"1":{"both":counts}}}})
        path = self.path/"pairs.json"
        path.write_text(json.dumps(data))
        self.assertEqual(len(list(export.flow_rows(self.path,{}))),6)
        counts["miss"] = 1
        path.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError,"tổng cặp"):
            list(export.flow_rows(self.path,{}))
        cam.write_bytes(b"[]")
        with self.assertRaisesRegex(ValueError,"cặp ảnh"):
            list(export.flow_rows(self.path,{}))

    def test_coverage_denominator_and_link(self):
        for name in ("T20","T37"):
            folder = self.path/name
            folder.mkdir()
            (folder/"seal.json").write_bytes(b"{}")
        (self.path/"T37/pairs.json").write_bytes(b"{}")
        seal = export.digest(self.path/"T20/seal.json")
        score = self.path/"T20/metrics.json"
        score.write_text(json.dumps(dict(results=dict(synthetic=dict(duel=dict(switches=2))))))
        counts = dict(total=2,sameLocalAndBoth=1)
        d12 = dict(study="D12",release=False,independent=False,flow=seal,pairs=seal,
                   parents={"T20":[seal,export.digest(score),["duel"]]},
                   results=dict(synthetic=dict(duel=dict(counts=counts,topFive=2))))
        first = self.path/"D12-audit.json"
        first.write_text(json.dumps(d12))
        current = dict(all=dict(counts,bothComputed=1,unmatchedOnly=2),outsideTopFive={})
        d13 = dict(study="D13",release=False,independent=False,d12=export.digest(first),
                   results=dict(synthetic=dict(duel=current)))
        path = self.path/"D13-audit.json"
        path.write_text(json.dumps(d13))
        def rows():
            return list(export.switch_rows(self.path,lambda name,p: dict(id=name)))
        self.assertEqual(rows()[-1]["n"],0)
        current["all"]["unmatchedOnly"] = 1
        path.write_text(json.dumps(d13))
        with self.assertRaisesRegex(ValueError,"mất mẫu"):
            rows()
        first.write_text(json.dumps(d12)+" ")
        with self.assertRaisesRegex(ValueError,"liên kết D13"):
            rows()

    def test_follow_sensitivity_requires_full_count(self):
        from scripts import g04_follow_stress as study
        seal = dict(script=export.digest(Path(study.__file__)),parent=study.PARENT,plan=study.PLAN,
                    block=0,cases=[])
        (self.path/"seal.json").write_text(json.dumps(seal))
        doc = dict(seal=export.digest(self.path/"seal.json"),release=False,
                   base=study.D03,horizon=150,cases=[])
        (self.path/"metrics.json").write_text(json.dumps(doc))
        with patch.object(study,"pins",return_value=({},{})), patch.object(study,"locate",return_value={}):
            with self.assertRaises(ValueError):
                list(export.follow_sensitivity(self.path,{},0))

    def test_s12_control_and_labels(self):
        from scripts import g04_cycle_replay as study
        item = dict(case=["point",25,0],source="sig",files={"k":"pin"})
        values = dict(id5_gap={"idf1":.5},covered={"idf1":.5},origin={},revised={},lost=1,gained=0,
                      adjacent=dict(introduced=0,removed=1),gap=dict(introduced=0,removed=0),
                      phases=dict(same=dict(higher=1,lower=0,equal=1,defined=2,delta=2)))
        record = dict(item,results={"k":values})
        doc = dict(seal=study.PINS[0],study="S12",release=False,independent=False,
                   reference="reconstructed",cases=[record])
        with patch.object(study,"verified",return_value=[("B",item,None,None)]), patch.object(export,"read",return_value=doc):
            a,b,c = list(export.cycle_rows(self.path,{},0))
            self.assertEqual((a["mode"],b["control"],c["control"]),("id5_gap/B",)*3)
            self.assertEqual((b["lost"],b["removed"],c["n"],b["input"]),(1,1,2,"synthetic"))
            values["phases"]["same"]["equal"]=0
            with self.assertRaisesRegex(ValueError,"số pha"):
                list(export.cycle_rows(self.path,{},0))

    def test_m23_incomplete(self):
        doc = dict(release=False,site="Site03",status="MAP_ONLY",experiment="M23b",intervention="synthetic",
                   parent="a",centroid="a",scripts={"shopmap_density_study.py":"a"},cases=[])
        with patch.object(export,"read",return_value=doc),patch.object(export,"digest",return_value="a"):
            with self.assertRaisesRegex(ValueError,"Thiếu điều kiện"):
                list(export.density_rows(self.path,{}))
            doc["release"]=True
            with self.assertRaisesRegex(ValueError,"liên kết"):
                list(export.density_rows(self.path,{}))

    def test_d17_refuse_mismatched_parent(self):
        with patch.object(export,"read",return_value={"release":True}):
            with self.assertRaisesRegex(ValueError,"D17"):
                list(export.replay_rows(self.path,{}))

    def test_changed_frames_count(self):
        for value in (-1, 1.5, False, None, "0"):
            with self.assertRaisesRegex(ValueError,"Số đếm"):
                export.check_count(value)
        self.assertEqual(export.check_count(0),0)

    def test_timestamp_must_be_aware(self):
        with self.assertRaises(ValueError):
            export.revision([(0,"a")],"2026-12-22T00:00:00")

    def test_export_refuses_overwrite_and_formula(self):
        dest = self.path/"out.csv"
        with patch("sys.argv",["test",str(self.path),str(dest)]), \
                patch.object(export.subprocess,"check_output",return_value="1 a"), \
                patch.object(export,"records",return_value=[dict(id="a",unit="  =x")]) as rows:
            with self.assertRaises(ValueError):
                export.main()
            self.assertFalse(dest.exists())
            dest.write_text("before")
            rows.return_value=[dict(id="b")]
            with self.assertRaises(FileExistsError):
                export.main()
            self.assertEqual(dest.read_text(),"before")
