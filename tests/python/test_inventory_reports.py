"""Check the review bundle without reading external databases or rerunning studies."""
import hashlib
import json
import unittest

from packages.dataset_manifest.freshretail import REPO, sha, digest
from packages.dataset_validation import inventory_policy as policy
from packages.dataset_validation.inventory_summary import daily_signatures, reconstruction_signatures

REPORTS = REPO / "reports/tasks/inventory_digital_twin_v1"


def report(name):
    return json.loads((REPORTS / (name+".json")).read_bytes())


class ResearchIntegrity(unittest.TestCase):
    def test_references_match_full_aggregate_bundle(self):
        marker = report("study_inputs")
        self.assertEqual(set(marker["outputs"]), {name+".json" for name in (
            "anomaly_analysis", "recovery", "reconciliation_metrics", "inventory_reconstruction_metrics",
            "stage_timings", "policy_p5_results", "forecasting_results", "replenishment_simulation_results")})
        for name, signature in marker["outputs"].items():
            self.assertEqual(sha(REPORTS/name), signature, name)
        self.assertEqual(report("inventory_reconstruction_metrics")["implementations"], reconstruction_signatures())
        for key, item in report("forecasting_results")["panels"].items():
            self.assertEqual(item["source"], marker["indexes"][key])
            self.assertEqual(item["sha256"], marker["indexes"]["forecast-"+key])
            self.assertEqual(item["signature"]["protocol"], sha(REPO/"configs/research/inventory-forecast-v1.json"))
            self.assertEqual(item["signature"]["code"], sha(REPO/"packages/dataset_validation/inventory_forecast.py"))
            self.assertEqual(item["signature"]["features"], sha(REPO/"packages/retail_dashboard/inventory_features.py"))

    def test_missing_feed_contrasts_pair_every_origin_and_match_the_replay_code(self):
        study = report("decision_sensitivity")
        self.assertEqual(study["classification"], "SIMULATION_ONLY")
        self.assertIn("configs/research/inventory-decision-sensitivity-v1.json", study["implementations"])
        for name, sig in study["implementations"].items():
            self.assertEqual(hashlib.sha256((REPO/name).read_bytes().replace(b"\r\n", b"\n")).hexdigest(), sig)
        self.assertEqual({d["id"] for d in study["studies"]}, {"set-c", "set-d"})
        for d in study["studies"]:
            self.assertEqual(d["index"], report("study_inputs")["indexes"][d["id"]])
            for row in d["strata"].values():
                count = row["evaluated"]
                self.assertEqual(count + row["missingBalance"], row["sampled"])
                for n in ("requiredReplay", "duplicateEquivalent", "restored"):
                    self.assertEqual(row[n], count)
                self.assertEqual(row["changes"]["inventoryUnavailable"]["planning"], 0)
                for delta in row["changes"].values():
                    self.assertEqual(sum(delta["transitions"].values()), count)
                    self.assertEqual(delta["highPriority"]-row["baseline"]["highPriority"],
                                     delta["addedUrgent"]-delta["lostUrgent"])

    def test_daily_comparisons_have_the_same_support_as_the_ledger_audit(self):
        from packages.dataset_validation.inventory_alignment import signature
        data = report("sales_alignment")
        sources = report("study_inputs")["indexes"]
        daily = report("inventory_reconstruction_metrics")
        intervals = report("reconciliation_metrics")
        for dataset, row in data["sources"].items():
            self.assertEqual(row["contract"], signature(dataset, sources[dataset]))
            totals = row["totals"]
            combined = totals["total"]
            check = (daily["semantics"]["set-c"] if dataset == "set-c"
                     else intervals["independentSQL"])["salesIdentity"]
            self.assertEqual(combined["eligible"], check["adjacent"])
            self.assertEqual(combined["oneToOne"], check["matched"])
            self.assertEqual(combined["supported"] + combined["abstentions"], row["rows"])
            self.assertEqual(combined["sameDay"] - combined["oneSupported"], combined["gained"] - combined["lost"])
            self.assertEqual(sum(r["eligible"] for k, r in totals.items() if k[0].isdigit()), combined["eligible"])

    def test_calendar_review_separates_zero_sales_from_signed_matches(self):
        from packages.dataset_validation.inventory_calendar import PIN, PROTOCOL
        calendar = report("calendar_check")
        peers = report("sales_alignment")
        self.assertEqual(calendar["protocol"], sha(PROTOCOL))
        self.assertEqual(calendar["protocol"], PIN)
        self.assertEqual(calendar["mode"], "EXPLORATORY")
        for name, sig in calendar["implementations"].items():
            self.assertEqual(sha(REPO/name), sig)
        for name, row in calendar["sources"].items():
            self.assertEqual(row["source"], report("study_inputs")["indexes"][name])
            sales = row["sales"]["all"]
            ref = peers["sources"][name]["totals"]["total"]
            self.assertEqual((sales["eligible"], sales["common"], sales["peers"]),
                             (ref["eligible"], ref["supported"], ref["sameDay"]))
            self.assertEqual(sales["sunday"] - sales["oneToOne"], sales["gained"] - sales["lost"])
            self.assertEqual(sum(store["eligible"] for store in row["byStore"].values()), sales["eligible"])
            if name == "set-d":
                self.assertIsNone(row["noSales"])
                self.assertIsNone(row["profile"])
                continue
            self.assertEqual(row["profile"]["contract"]["source"], row["source"])
            zero = row["noSales"]
            for key in ("changed", "eligible", "increased", "decreased", "toZero"):
                self.assertEqual(zero["all"][key], sum(zero[group][key]
                                 for group in ("lastSunday", "otherSunday", "otherDay")))
            self.assertEqual(zero["all"]["changed"], zero["all"]["increased"] + zero["all"]["decreased"])

    def test_gap_review_matches_the_replay_and_retains_right_censored_windows(self):
        result = report("reconciliation_metrics")
        gap = result["independentSQL"]["gapReview"]
        summary = result["intervals"]
        comparison = result["independentSQL"]["priorComparison"]
        self.assertEqual(comparison["protocol"], sha(REPO/"configs/research/inventory-gap-balance-v1.json"))
        for name, vector in comparison["byClosingObservation"].items():
            self.assertLessEqual(sum(vector), summary["coverage"][name])
            for counts in comparison["cohorts"].values():
                self.assertEqual([sum(r[name][j] for r in counts.values()) for j in range(3)], vector)
        self.assertLessEqual(sum(comparison["byClosingObservation"]["missing"]),
                             gap["groups"]["interrupted"]["ageDays"]["1"])
        self.assertEqual(gap["protocol"], sha(REPO/"configs/research/inventory-gap-review-v1.json"))
        self.assertEqual(gap["missing"], summary["coverage"]["missing"])
        self.assertEqual(gap["missing"] - gap["withoutPositiveSale"], summary["positiveSalesMissing"])
        self.assertEqual(sum(row["keys"] for row in gap["groups"].values()), summary["positiveSalesMissing"])
        for kind, row in gap["groups"].items():
            self.assertEqual(row["distinctGaps"] + row["repeatedKeys"], row["keys"])
            for field in ("ageDays", "priorSign"):
                self.assertEqual(sum(row[field].values()), row["keys"] if kind == "interrupted" else 0)
            self.assertEqual(sum(r["keys"] for r in row["postReview"].values()), row["keys"])
            for r in row["postReview"].values():
                for fields in (("positive", "negative", "zero"), ("day1", "days2to3", "days4to7")):
                    self.assertEqual(sum(r.get(k, 0) for k in fields) + r.get("noneObserved", 0), r["keys"])

    def test_size_bounds_are_conditional_and_every_published_movement_is_counted(self):
        result = report("apparel_study")
        manifest = REPO/"configs/research/inventory-apparel-v1.json"
        source = json.loads(manifest.read_bytes())
        self.assertEqual(result["mode"], "SIMULATION_ONLY")
        self.assertEqual(result["release"], "NONCOMMERCIAL_RESEARCH_ONLY")
        self.assertEqual(result["license"], source["license"])
        self.assertEqual(result["revision"], source["revision"])
        self.assertIn("configs/research/inventory-apparel-v1.json", result["implementations"])
        for name, sig in result["implementations"].items():
            self.assertEqual(hashlib.sha256((REPO/name).read_bytes().replace(b"\r\n", b"\n")).hexdigest(), sig)
        self.assertEqual(result["evaluated"], result["coverage"]["products"])
        self.assertEqual(sum(result["observations"].values()), sum(f["rows"] for f in source["files"]))
        self.assertEqual(result["knownBalances"] + result["verifiedReceipts"], 0)
        self.assertGreater(result["prefixChecks"], 0)
        cases = result["scenarios"]
        for case in cases.values():
            self.assertEqual(case["hiddenByPooling"], case["bySize"] - case["pooled"])
            self.assertGreaterEqual(case["hiddenByPooling"], 0)
            self.assertEqual(case["sales"], result["signedAmounts"]["Sales"])
            self.assertEqual(case["assumedArrivals"] + case["pending"] + case["excludedRepeated"],
                             result["signedAmounts"]["ReplenishmentOrder"])
        self.assertEqual(cases["credit"]["assumedCredits"], -result["signedAmounts"]["NetUnits"])
        self.assertEqual(cases["all"]["excludedRepeated"], 0)
        for name in ("day1", "day3", "day7"):
            self.assertEqual(cases[name]["lower"], 0)

    def test_daily_rotation_keeps_reference_work_and_counts_displaced_repeats(self):
        study = report("queue_rotation")
        self.assertEqual(study["classification"], "SIMULATION_ONLY")
        self.assertIn(study["protocol"], study["implementations"])
        for filename, signature in study["implementations"].items():
            self.assertEqual(hashlib.sha256((REPO/filename).read_bytes().replace(b"\r\n", b"\n")).hexdigest(), signature)
        performance = report("performance_metrics")
        indexes = performance["transferHTTP"]["parallel"]["indexes"]
        proof = report("projection_replay")
        self.assertEqual(proof["commit"], performance["transferHTTP"]["commit"])
        self.assertEqual(proof["rotationReportSha256"], sha(REPORTS/"queue_rotation.json"))
        weekly = proof["results"]["view-test-shop"]
        self.assertEqual(weekly["reference"], performance["transferHTTP"]["extensions"]["view-test-shop"])
        self.assertEqual(weekly["current"], report("study_inputs")["indexes"]["view-test-shop"])
        self.assertEqual(weekly["source"], indexes["test-shop"])
        self.assertEqual(set(study["results"]), {"set-c", "set-d"})
        for dataset, panel in study["results"].items():
            self.assertEqual(panel["source"], indexes[dataset])
            self.assertEqual(panel["view"], indexes["queue-"+dataset])
            verified = proof["results"]["queue-"+dataset]
            self.assertEqual(verified["priorBuilder"], panel["builder"])
            self.assertEqual(verified["reference"], panel["view"])
            self.assertEqual(verified["builder"], verified["rotation"]["builder"])
            self.assertEqual(verified["source"], panel["source"])
            self.assertEqual(verified["due"], panel["jobs"])
            self.assertEqual(verified["current"], verified["rotation"]["view"])
            for key in ("rebuilt", "reused"):
                self.assertEqual(verified["current"], verified[key]["sha256"])
            frames = report("queue_build")["results"][dataset]["frames"]
            for key in ("days", "due", "stores"):
                self.assertEqual(verified[key], frames[key])
            self.assertEqual(verified["commonDigest"], frames["actualDigest"])
            self.assertEqual(verified["matchedPayloadBytes"], frames["payloadBytes"])
            self.assertEqual(panel["build"]["node"]["tasks"], panel["jobs"])
            self.assertEqual(set(panel["budgets"]), {"5", "10", "20"})
            for k, arms in panel["budgets"].items():
                for arm, row in arms.items():
                    self.assertEqual(row["complete"]["storeDays"], 7*row["complete"]["weeks"])
                    self.assertEqual(row["complete"]["storeDays"]+row["partial"]["storeDays"], panel["days"])
                    self.assertEqual(row["complete"]["due"]+row["partial"]["due"], panel["jobs"])
                    for group in ("complete", "partial"):
                        part = row[group]
                        self.assertEqual(part["original"], arms["guarded"][group]["original"])
                        self.assertEqual(part["slots"]+part["unscheduledSlotsNeeded"], part["due"])
                        self.assertLessEqual(part["slots"], int(k)*part["storeDays"])
                        self.assertEqual(part["additional"], part["proposed"]["cases"]-part["original"]["cases"])
                        self.assertEqual(part["additional"]+part["advanced"], part["changedSlots"])
                        self.assertEqual(part["lostIntroductions"], 0)
                        f = part["repeatFollowUp"]
                        self.assertEqual(f["nextDay"]+f["laterThisWeek"]+f["noRepeatByWeekEnd"]+f["weekEnd"],
                                         part["changedSlots"])
                        if arm == "guarded":
                            self.assertEqual(part["consecutiveDeferrals"], 0)
                            self.assertEqual(part["changedReason"], 0)
                            self.assertEqual(part["displacedReasons"], part["addedReasons"])

    def test_http_comparison_covers_identical_inputs_and_ordered_responses(self):
        performance = report("performance_metrics")
        for name, sig in performance["comparison"]["files"].items():
            self.assertEqual(hashlib.sha256((REPO/name).read_bytes().replace(b"\r\n", b"\n")).hexdigest(), sig)
        serial, parallel = (performance["http"][n] for n in ("serial", "parallel"))
        for key in ("indexes", "requests", "bytes", "version", "requestResponseSha256", "host"):
            self.assertEqual(serial[key], parallel[key], key)
        self.assertEqual(serial["dispatch"], "SERIAL")
        self.assertEqual(parallel["dispatch"], "BOUNDED_PARALLEL")
        self.assertGreater(parallel["serverCounters"]["offloaded"], 0)
        self.assertEqual(parallel["serverCounters"]["busy"], 0)
        indexes = report("study_inputs")["indexes"]
        for key in ("set-c", "set-d", "set-a", "test-shop", "bhagwati", "restockcheck"):
            self.assertEqual(parallel["indexes"][key], indexes[key])
        self.assertEqual(parallel["indexes"]["apparel"], report("apparel_study")["index"])
        self.assertEqual(parallel["indexes"]["validation"], indexes["policy-validation"])
        for group in ("concurrent", "crossStore", "distinctStores"):
            self.assertEqual(parallel[group]["ms"]["n"], serial[group]["ms"]["n"])
        self.assertEqual(parallel["beforeTransfer"], serial["beforeTransfer"])
        self.assertEqual(parallel["beforeCommercial"], serial["beforeCommercial"])
        self.assertEqual(parallel["indexes"]["cgc-primary"], report("commercial_flows")["reduction"]["index"])
        self.assertEqual(parallel["skipped"], [])
        self.assertEqual(serial["skipped"], [])
        for date, panel in report("intraday_transfer")["days"].items():
            for prefix, field in (("tw-nhi-", "source"), ("risk-tw-nhi-", "scores")):
                self.assertEqual(parallel["indexes"][prefix+date], panel["build"][field])
        for group in ("serial", "parallel"):
            run = performance["http"][group]
            previous = performance["priorHTTP"][group]
            transfer = performance["transferHTTP"][group]
            for key in ("requests", "bytes"):
                self.assertEqual(run["beforeTransfer"][key], previous[key])
                self.assertEqual(run["beforeCommercial"][key], transfer[key])
            for dataset, panel in report("queue_build")["results"].items():
                self.assertEqual(previous["indexes"]["queue-"+dataset], panel["frames"]["reference"])
                self.assertEqual(transfer["indexes"]["queue-"+dataset], panel["frames"]["actual"])
                proof = report("projection_replay")["results"]["queue-"+dataset]
                self.assertEqual(run["indexes"]["queue-"+dataset], proof["current"])
            additional = sum(1 + run["routes"][key]["ms"]["n"] for key in
                             ("NHI_switch_morning", "NHI_April_as_of", "NHI_April_session"))
            self.assertEqual(run["beforeCommercial"]["requests"], run["beforeTransfer"]["requests"] + additional)
            archived = sum(1 + run["routes"][key]["ms"]["n"] for key in ("CGC_catalog", "CGC_replay"))
            self.assertEqual(run["requests"], run["beforeCommercial"]["requests"] + archived)

    def test_interval_risk_has_a_different_target_and_an_unseen_outcome_denominator(self):
        from packages.dataset_validation.inventory_balance import signature
        from packages.dataset_validation import inventory_balance_replay as parity
        frozen = report("forecasting_results")["intervalRisk"]
        proof = report("study_inputs")["intervalReplay"]
        bounds, sealed = parity.reference()
        self.assertEqual(frozen, sealed)
        self.assertEqual(proof["frozen"]["forecast"], sha(REPORTS/"forecasting_results.json"))
        self.assertEqual(proof["frozen"]["index"], frozen["sha256"])
        self.assertEqual(proof["frozen"]["features"], frozen["contract"]["origins"])
        self.assertEqual(proof["frozen"]["audit"], parity.AUDIT_SHA)
        self.assertEqual(proof["frozen"]["protocol"], parity.frozen.PIN)
        self.assertEqual(proof["verifier"], sha(REPO/"packages/dataset_validation/inventory_balance_replay.py"))
        self.assertEqual(proof["evaluatedFolds"], len(frozen["folds"]))
        self.assertEqual(proof["pooled"], bounds["pooled"])
        parity.check_rows(proof["tables"])
        self.assertEqual(set(proof["current"]), {"rows", "models", "sha256", "contract"})
        for key in ("rows", "models"):
            self.assertEqual(frozen[key], proof["current"][key])
        result = {**frozen, **proof["current"]}
        indexes = report("study_inputs")["indexes"]
        self.assertEqual(result["sha256"], indexes["balance-set-d"])
        self.assertEqual(result["contract"], signature(indexes["set-d"], indexes["balance-features"]))
        self.assertEqual(result["support"]["keys"], report("reconciliation_metrics")["intervals"]["keys"])
        for fold in result["folds"]:
            self.assertLessEqual(fold["fit"]["calibrationCutoff"], fold["fit"]["first"])
            self.assertLess(fold["fit"]["historical"]["last"], fold["fit"]["first"])
            self.assertEqual(fold["origins"], fold["evaluated"] + fold["missing"] + fold["negative"])
            for rows in fold["workloads"].values():
                for row in rows:
                    self.assertEqual(row["selected"], row["unknown"]+row["hit"]+row["false"])
                    self.assertLessEqual(row["selected"], row["budget"]*row["eligibleStoreDays"])

    def test_balance_replay_detects_score_changes_even_with_identical_counts_and_aggregate_hits(self):
        import sqlite3
        from packages.dataset_validation import inventory_balance_replay as parity
        values = [("S", "A", "-", "2024-01-01", .91), ("S", "B", "-", "2024-01-01", .92)]
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE scores(store,sku,channel,day,risk)")
        db.executemany("INSERT INTO scores VALUES(?,?,?,?,?)", values)
        first = parity.rows_digest(db, "scores")
        db.execute("DELETE FROM scores")
        db.executemany("INSERT INTO scores VALUES(?,?,?,?,?)", reversed(values))
        self.assertEqual(parity.rows_digest(db, "scores"), first)
        db.execute("UPDATE scores SET risk = CASE sku WHEN 'A' THEN .92 ELSE .91 END")
        changed = parity.rows_digest(db, "scores")
        self.assertEqual(changed["rows"], first["rows"])
        self.assertNotEqual(changed["sha256"], first["sha256"])
        actual = report("study_inputs")["intervalReplay"]["tables"]
        actual["scores"]["sha256"] = changed["sha256"]
        with self.assertRaisesRegex(ValueError, "differ from the registered study"):
            parity.check_rows(actual)

    def test_simulation_claims_match_the_current_builders(self):
        bundle = report("replenishment_simulation_results")
        daily = bundle["daily"]
        self.assertEqual(daily["implementations"], daily_signatures())
        self.assertEqual(daily["unchanged"], len(daily["examples"]))
        self.assertGreater(daily["unchanged"], 0)
        self.assertEqual(daily["trajectories"], daily["setup"]["samples"] * len(daily["examples"]) *
                         (len(daily["scenarios"])*len(daily["leadSensitivity"])+len(daily["policiesAtThreeDays"])))
        self.assertEqual(bundle["weekly"]["reference"], report("study_inputs")["indexes"]["vn2"])
        self.assertEqual(bundle["weekly"]["protocol"], sha(REPO/"configs/research/inventory-vn2-v1.json"))

    def test_post_review_calls_match_the_sealed_arm_totals_and_net_losses(self):
        evidence = report("policy_calls")
        self.assertEqual(evidence["protocol"], policy.LOCK)
        self.assertEqual(evidence["classification"], "RETROSPECTIVE_ONLY")
        self.assertEqual(evidence["default"], "P0")
        for name, signature in evidence["implementations"].items():
            self.assertEqual(hashlib.sha256((REPO/name).read_bytes().replace(b"\r\n", b"\n")).hexdigest(), signature)
        windows = report("policy_p5_results")["windows"]
        self.assertEqual(set(evidence["results"]), set(windows)-{"development"})
        indexes = report("study_inputs")["indexes"]
        for name, window in evidence["results"].items():
            self.assertEqual(window["index"], indexes["policy-"+name])
            expected = windows[name]["budgets"]
            catalog = window["catalog"]
            self.assertEqual(catalog["days"], 7*len(expected["10"]["weeks"]))
            self.assertLessEqual(catalog["missingAtWeekStart"], catalog["firstObservedLater"])
            self.assertLessEqual(catalog["firstObservedLater"]+catalog["inactiveAfterLast"], catalog["absent"])
            self.assertEqual(set(window["budgets"]), set(expected))
            for k, measurements in window["budgets"].items():
                self.assertEqual(catalog["active"], measurements["storeDays"])
                self.assertEqual(catalog["absent"], measurements["inactiveDays"])
                self.assertLessEqual(measurements["maxRows"], int(k)*6)
                totals = measurements["totals"]
                self.assertEqual(set(totals), set(expected[k]["total"]))
                for arm, row in totals.items():
                    locked = expected[k]["total"][arm]
                    self.assertEqual(measurements["storeDays"], locked["storeDays"])
                    self.assertEqual(row, {key: locked[key] for key in evidence["fieldsChecked"]})
                for ref in ("P0", "P3"):
                    paired = measurements["byReference"][ref]
                    self.assertEqual(paired["lost"], paired["lostToNear"] + paired["lostWithNoHit"])
                    self.assertEqual(paired["morningLost"], sum(paired["sameSlot"].values()))
                    self.assertEqual(paired["gained"] - paired["lost"], totals["P5"]["early"] - totals[ref]["early"])
                self.assertEqual(measurements["byReference"]["P0"]["morningLost"], totals["P5"]["morningLost"])

    def test_selection_and_evaluator_match_all_reported_windows(self):
        result = report("policy_p5_results")
        seal = json.loads(policy.FROZEN.read_bytes())
        self.assertEqual(seal["files"], policy.sources())
        self.assertEqual(digest(seal["files"]), result["implementation"])
        self.assertEqual(result["protocol"], policy.LOCK)
        self.assertEqual(result["selected"], seal["selected"])
        self.assertEqual(result["default"], "P0")
        self.assertEqual(result["confirmation"], policy.PLAN["confirmation"])
        self.assertEqual(set(result["windows"]), set(policy.PLAN["intervals"]))
        for name, block in result["windows"].items():
            self.assertEqual([block["block"][x] for x in ("first", "last")], policy.PLAN["intervals"][name])
            self.assertEqual(block["budgets"]["10"]["checks"]["originalTraceParity"], "PASS")
            if name != "development":
                self.assertEqual(set(block["budgets"]), {"5", "10", "20"})
                for budget, row in block["budgets"].items():
                    self.assertEqual(set(row["total"]), set(policy.BASE+["P5"]))
                    for arm in row["total"].values():
                        self.assertEqual(arm["issued"], arm["early"]+arm["near"]+arm["false"])
                        self.assertLessEqual(arm["issued"], int(budget)*arm["storeDays"])
