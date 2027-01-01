"""Checks of the two-clock projection and leakage controls without the external feed."""
import sqlite3
import hashlib
import json
import unittest
from unittest.mock import patch

import numpy as np

from packages.dataset_manifest import inventory_nhi as feed
from packages.dataset_validation import inventory_intraday as index
from packages.dataset_validation import inventory_intraday_study as study


class Intraday(unittest.TestCase):
    def test_fixed_horizon_results_match_the_independent_as_of_work_replay(self):
        folder = feed.REPO/"reports/tasks/inventory_digital_twin_v1"
        data = json.loads((folder/"intraday_results.json").read_bytes())
        results, work, build = data["research"], data["work"], data["build"]
        self.assertEqual(results["protocol"], feed.PROTOCOL_PIN)
        self.assertEqual(results["source"], build["sha256"])
        self.assertEqual(results["risk"]["contract"], study.signature(build["sha256"]))
        self.assertEqual(work["scores"], results["risk"]["sha256"])
        self.assertEqual(work["source"], results["source"])
        self.assertEqual(work["model"], results["forecast"]["fit"]["model"]["sha256"])
        for file, digest in work["implementations"].items():
            raw = (feed.REPO/file).read_bytes().replace(b"\r\n", b"\n")
            self.assertEqual(hashlib.sha256(raw).hexdigest(), digest)
        observations = 0
        for panel in results["polling"].values():
            for item in panel["items"].values():
                observations += item["sourceBalances"]
                self.assertEqual(item["strides"]["1"]["carry"]["coverage"], 1)
                for stride in item["strides"].values():
                    for mode in ("carry", "max300"):
                        ref = stride[mode]
                        self.assertEqual(ref["n"], ref["compared"]+ref["tooOld"]+ref["noReading"])
        self.assertEqual(observations, results["summary"]["observations"])
        self.assertEqual(work["postReviewIdentical"], work["proposals"])
        self.assertEqual(results["forecast"]["explanations"]["n"], work["proposals"])
        chosen = results["forecast"]["cohorts"]["all"]["models"]["lightgbm"]["topOnePercent"]
        observed = work["cohorts"]["all"]
        self.assertEqual((chosen["issued"], chosen["tp"], chosen["fp"], chosen["unresolved"]),
                         (observed["issued"], observed["zero"], observed["positive"], observed["missing"]+observed["outside"]))
        for a, b in (("MASK-A", "MASK-C"), ("seenInLastFive", "notInLastFive"), ("newSourceTime", "repeatedSourceTime")):
            for key, n in observed.items():
                self.assertEqual(work["cohorts"][a][key]+work["cohorts"][b][key], n)
        episodes = results["forecast"]["supplementary"]["results"]["lightgbm"]
        self.assertEqual(episodes["onsets"], episodes["covered"]+episodes["untouched"])
        self.assertEqual(episodes["issued"], sum(episodes[k] for k in (
            "covered", "repeatedCredits", "noZeroObserved", "unknownGap", "rightCensored")))

    def test_projection_keeps_ordinal_and_zero_and_discards_contact_fields(self):
        published = "2020-03-28T02:22:04Z"
        line = "AB12345678,NameX,AddressX,PhoneX,0,9,2020/03/28 10:20:46"
        header = ",".join(feed.FIELDS)+"\n"
        result, n, instant = feed.project((header+line).encode(), published)
        self.assertEqual(n, 1)
        self.assertEqual(result, (feed.alias("AB12345678")+",1,0,9\n").encode())
        self.assertEqual(instant, "2020-03-28T02:20:46Z")
        for bad in (line+"\n"+line, line.replace("10:20", "10:25"), line.replace(",0,", ",,"),
                    line.replace(",9,", ",-1,"), line.replace("03/28", "02/31")):
            with self.subTest(row=bad), self.assertRaises(ValueError):
                feed.project((header+bad).encode(), published)
        with self.assertRaises(ValueError):
            feed.source_url("latest")
        doc = feed.source()
        self.assertEqual(len(doc["files"]), len({f["instant"] for f in doc["files"]}))
        self.assertEqual(len({f["frame"] for f in doc["publications"]}), 83)

    def test_simultaneous_publications_do_not_create_inventory_changes_or_mask_a_conflict(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        src = feed.source()
        first = src["files"][0] | {"rows": 1}
        second = first | {"published": src["publications"][1]["published"]}
        with patch.object(index, "records", return_value=[("TW-00000000000001", 1, 0, 20)]):
            meta = index.populate(db, {"schema": "synthetic"}, [first, second])
            self.assertEqual(meta["summary"]["publicationRows"], 2)
            self.assertEqual(meta["summary"]["observations"], 2)
            db2 = sqlite3.connect(":memory:")
            self.addCleanup(db2.close)
            with self.assertRaisesRegex(ValueError, "Conflicting simultaneous"):
                index.populate(db2, {}, [first, second | {"sha256": "f"*64}])

    def test_future_and_missing_balances_do_not_enter_the_positive_origins_or_ranking(self):
        x = np.array([[10, 2], [9, -1], [7, 0], [6, 2], [6, 0], [-1, 0], [4, 1], [0, 0]])
        time = np.arange(len(x))*120
        step, col, features = study.features(x, time, time-10)
        self.assertTrue(np.all(x[step, col] > 0))
        self.assertTrue(np.isnan(features[(step == 3) & (col == 0), 5]).all())
        altered = x.copy()
        altered[5:] = 1000
        a, b, f = study.features(altered, time, time-10)
        for before, after in ((step,a), (col,b), (features,f)):
            np.testing.assert_equal(before[step < 5], after[a < 5])
        # First eligible item wins a tie before its missing label is known.
        result = study.alarms(np.array([-1, 0]), study.ranked(np.array([0, 0]), np.array([.3, .3])))
        self.assertEqual((result["issued"], result["unresolved"], result["tp"]), (1, 1, 0))
        self.assertTrue(np.all(study.outcomes(x, step, col)[step > 2] == -1))

    def test_zero_transition_credited_once_and_not_across_a_gap_or_beyond_the_end(self):
        x = np.array([[9], [9], [6], [0], [4], [-1], [0], [8]])
        time = np.arange(len(x))*120
        sources = time.copy()
        sources[1] = sources[0]
        step, col = np.nonzero(x > 0)
        found = study.episode_diagnostics(x, time, sources, step, col, np.ones(len(step), dtype=bool))
        self.assertEqual((found["onsets"], found["covered"], found["repeatedCredits"]), (1, 1, 2))
        self.assertEqual((found["onRepeatedSource"], found["unknownGap"], found["rightCensored"]), (1, 1, 1))
        missed = study.events(x, time, 5)
        self.assertEqual(missed["endedBeforeRead"], 1)
        result = study.polling(x, time, sources, [1, 5])
        self.assertEqual(result["sourceBalances"], 6)
        self.assertEqual(result["strides"]["5"]["carry"]["falsePositiveBalance"], 1)
        self.assertEqual(result["strides"]["5"]["max300"]["falsePositiveBalance"], 0)
        self.assertLess(result["strides"]["5"]["max300"]["coverage"], 1)
