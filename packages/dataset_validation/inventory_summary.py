"""Export small aggregates for review. Keep all source rows, examples with score vectors and models local."""
from __future__ import annotations

from collections import defaultdict
import hashlib
import json
import math
import os
import tempfile

from packages.dataset_manifest.freshretail import REPO
from packages.dataset_manifest.inventory import require, reserve, study_root
from packages.dataset_validation.inventory_index import checked_artifact, contract

CONFIG = REPO/"configs/research"
DATASETS = ("set-c", "set-d", "set-a", "test-shop")


def checksum(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def reconstruction_signatures():
    sources = (
        "scripts/inventory_experiment.mjs",
        "packages/contracts/inventory_observation.mjs",
        "packages/contracts/inventory_source.mjs",
        "packages/contracts/evidence_state.mjs",
        "packages/dataset_manifest/inventory_reader.mjs",
        "packages/retail_dashboard/evidence_state_engine.mjs",
        "packages/retail_dashboard/evidence_state_reducer.mjs",
        "packages/retail_dashboard/inventory_store.mjs",
        "packages/retail_dashboard/inventory_ledger.mjs",
        "packages/retail_dashboard/inventory_decision.mjs",
    )
    return {f: hashlib.sha256((REPO/f).read_bytes().replace(b"\r\n", b"\n")).hexdigest() for f in sources}


def daily_signatures():
    sources = ("scripts/inventory_sensitivity.mjs", "packages/retail_dashboard/inventory_simulation.mjs",
               "packages/retail_dashboard/whatif_operations.mjs", "packages/retail_dashboard/inventory_ledger.mjs")
    return {f: hashlib.sha256((REPO/f).read_bytes().replace(b"\r\n", b"\n")).hexdigest() for f in sources}


def pick(obj, fields):
    return {k: obj[k] for k in fields.split() if k in obj}


def rounded(obj):
    if isinstance(obj, dict):
        return {k: rounded(x) for k, x in obj.items()}
    if isinstance(obj, list):
        return [rounded(x) for x in obj]
    return round(obj, 9) if isinstance(obj, float) else obj


def pretty(value, level=0):
    """Keep one small metric vector on one line to make fold comparisons readable in diffs."""
    flat = json.dumps(value, ensure_ascii=False, allow_nan=False)
    if len(flat) <= 195 or not isinstance(value, (list, dict)):
        return flat
    space = '  ' * level
    joiner = ',\n' + space + '  '
    if isinstance(value, dict):
        elements = [json.dumps(str(k))+": "+pretty(v, level+1) for k, v in value.items()]
        start, end = "{", "}"
    else:
        elements = [pretty(v, level+1) for v in value]
        start, end = "[", "]"
    return start+'\n'+space+'  '+joiner.join(elements)+'\n'+space+end


class Export:
    def __init__(self):
        self.root = study_root()
        self.output = self.root / "summary"
        require(not self.output.is_symlink() and not self.output.is_junction(), "Invalid output")
        self.output.mkdir(exist_ok=True)
        self.sources = {}
        self.outputs = {}
        self.indexes = {}
        self.measured = {}

    def read(self, name):
        path = self.root / (name+".json")
        require(path.is_file() and not path.is_symlink() and path.stat().st_size <= 8_000_000, "Invalid study")
        self.sources[name] = checksum(path)
        return json.loads(path.read_bytes())

    def verify_index(self, name, **expected):
        doc, _ = checked_artifact(self.root, name, expected)
        require(doc == self.read(name), "Index changed while reporting")
        self.indexes[name] = doc["sha256"]
        return doc

    def save(self, name, doc):
        path = self.output/(name+".json")
        require(not path.is_symlink() and not path.is_junction(), "Invalid report")
        expected = rounded(doc)
        encoded = (pretty(expected)+"\n").encode("utf8")
        require(json.loads(encoded) == json.loads(json.dumps(expected, allow_nan=False)), "Lost report field")
        with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".part", delete=False) as tmp:
            tmp.write(encoded)
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(tmp.name, path)
        self.outputs[path.name] = checksum(path)

    def reconstruction(self):
        implementations = reconstruction_signatures()
        stats = {}
        events = {}
        audit = self.read("source-audit")
        for key in DATASETS:
            part = self.verify_index(key, contract=contract(key))
            row = self.read("metrics-"+key)
            require(row.pop("implementations") == implementations, "Reconstruction code changed")
            require(row["index"] == part["sha256"] and row["dataset"] == key and not row["rejected"],
                    "Metrics and verified partition differ")
            self.measured[key] = row.pop("performance")
            events[key] = {k: row.pop(k) for k in ("issues", "issuesOnKeys", "issuesOnSourceRows", "examples",
                                                    "audit", "workload") if k in row}
            if key != "set-d":
                require(row["states"] == sum(row["status"].values()) and
                        row["rows"]+row["internalGaps"] == row["states"], "Timeline mismatch")
            stats[key] = row
        d = stats.pop("set-d")
        join = audit["join"]
        require(join["index"] == d["index"] and d["linesAfterJoin"] == d["salesRows"] == join["inclusive"]["lines"]
                and d["keys"] == join["inclusive"]["keys"] == join["salesIdentity"]["keys"] and
                all(d["coverage"][k] == join["inclusive"][k] for k in ("zero", "positive", "negative", "missing")),
                "Independent interval counts differ")
        gaps = join["gapReview"]
        require(gaps["protocol"] == checksum(CONFIG/"inventory-gap-review-v1.json") and
                join["priorComparison"]["protocol"] == checksum(CONFIG/"inventory-gap-balance-v1.json") and
                gaps["missing"] == d["coverage"]["missing"] and
                sum(g["keys"] for g in gaps["groups"].values()) == d["positiveSalesMissing"],
                "Coverage investigation differs from ledger replay")
        pickup = self.read("pickup-study")
        self.verify_index("restockcheck", sha256=pickup["index"], summary=pickup["summary"], contract=pickup["contract"])
        from .inventory_grocery import contract as grocery_contract
        grocery = self.verify_index("bhagwati", contract=grocery_contract())
        build = self.read("bhagwati-build")
        sales = self.read("metrics-bhagwati")
        require(sales.pop("implementations") == implementations, "Grocery replay code changed")
        require(grocery["sha256"] == build["sha256"] == sales["index"] and build["profiles"] == 24 and
                build["sales"] == sales["states"] == sales["rows"] == sales["status"]["UNKNOWN_INVENTORY"] == 2184 and
                sales["raw"]["zeroSales"] == build["salesZero"] and not sales["issues"] and
                not any((sales["balances"], build["receipts"], build["rejects"], sales["workload"]["candidatePeriods"])),
                "Grocery sales cannot establish inventory movements")
        self.measured["bhagwati"] = sales.pop("performance")
        self.measured["bhagwatiBuild"] = build.pop("timing")
        stats["bhagwati"] = {**sales, "workbook": build}
        self.save("inventory_reconstruction_metrics", dict(classification="RESEARCH_ONLY", tables=stats,
                  implementations=implementations,
                  semantics=audit["semantics"], pickup=pickup))
        self.save("reconciliation_metrics", dict(intervals=d, independentSQL=join,
                  definition="Closed business-day intervals, 9999-12-31 open end, no calendar expansion. "
                             "Sales-only and all-signed identities are diagnostics. No restock inferred.",
                  sourceTables=audit["files"]))
        self.save("anomaly_analysis", dict(sources=events, evidence="DIAGNOSTIC",
                  unit="Store, SKU, channel and business period. Overlap allowed. Not verified incidents or losses.",
                  denominator="Set D is evaluated only on distinct sales keys. Others span first to last row per pair."))
        self.measured["sourceAuditSeconds"] = audit["wallSeconds"]
        self.measured["projection"] = self.read("projection")
        for row in self.measured["projection"]:
            require(row["indexSha256"] == self.indexes[row["dataset"]], "Stale projection timing")
            if "view" in row:
                self.verify_index("view-"+row["dataset"], sha256=row["view"]["sha256"])
                require(row["view"]["sameProducts"], "Projection mismatch")
        recovery = self.read("recovery")
        require(recovery["live"] == self.indexes[recovery["dataset"]] and recovery["liveUnchanged"] and
                not recovery["interruptionVisible"], "Incompatible recovery evidence")
        self.save("recovery", recovery)

    def simulation(self):
        from .inventory_vn2 import planning_contract
        daily = self.read("simulation-study")
        weekly = self.read("vn2-study")
        require(daily["indexSha256"] == self.indexes["set-c"] and
                daily["mode"] == "SIMULATION_ONLY" and daily["version"] == "inventory.replenishment.1.4"
                and daily["unchanged"] == len(daily["examples"]) == 12 and daily["trajectories"] == 91_200 and
                daily["implementations"] == daily_signatures(), "Unknown simulation reference")
        reference = self.verify_index("vn2", contract=planning_contract(self.indexes["set-a"]))
        require(weekly["source"] == self.indexes["set-a"] and
                weekly["protocol"] == checksum(CONFIG/"inventory-vn2-v1.json") and
                weekly["reference"] == reference["sha256"] and
                weekly["coverage"]["discrepancies"] == 0 and weekly["prefixChecks"] == 599*6*3, "Unverified contest")
        service = self.read("vn2-service")
        require(service["source"] == weekly["source"] and service["reference"] == weekly["reference"] and
                service["protocol"] == checksum(CONFIG/"inventory-vn2-service-v1.json") and
                service["checks"] == 6*sum(r["offers"] for r in service["conditions"].values()),
                "Service analysis disconnected from weekly inputs")
        for arm in ("published", "historical"):
            require(all(weekly["totals"][arm][k] == v for k, v in service["totals"][arm].items() if k != "fill"),
                    "Original comparator changed")
        require(set(service["implementations"]) == {"scripts/inventory_service.mjs",
                                                     "packages/retail_dashboard/inventory_service.mjs"} and
                all(hashlib.sha256((REPO/f).read_bytes().replace(b"\r\n", b"\n")).hexdigest() == sig
                    for f, sig in service["implementations"].items()), "Stale service study")
        self.measured["vn2Service"] = service.pop("performance")
        self.measured["dailySimulation"] = daily.pop("performance")
        self.measured["vn2"] = weekly.pop("performance")
        cycle = self.read("cycle-study")
        require(cycle["source"] == self.indexes["bhagwati"] and cycle["status"] == "SIMULATION_ONLY" and
                cycle["protocol"] == checksum(CONFIG/"inventory-bhagwati-v1.json") and
                cycle["pairedChecks"] == 918 and cycle["trajectories"] == 5508 and cycle["unchanged"] == 48,
                "Stale delivery comparison")
        dependencies = {"scripts/inventory_cycle.mjs", "packages/retail_dashboard/inventory_cycle.mjs",
                        "packages/retail_dashboard/whatif_operations.mjs", "packages/retail_dashboard/inventory_ledger.mjs",
                        "packages/contracts/inventory_observation.mjs", "packages/contracts/inventory_source.mjs",
                        "packages/retail_dashboard/inventory_store.mjs", "packages/dataset_manifest/inventory_reader.mjs"}
        require(set(cycle["implementations"]) == dependencies and
                all(hashlib.sha256((REPO/f).read_bytes().replace(b"\r\n", b"\n")).hexdigest() == sig
                    for f, sig in cycle["implementations"].items()), "Changed delivery schedule")
        self.measured["supplyCycle"] = cycle.pop("performance")
        self.save("replenishment_simulation_results", dict(daily=daily, weekly=weekly, serviceSensitivity=service,
                  supplyCycle=cycle,
                  evidence="SIMULATION_ONLY", dailyStockBasis="Assume one balance unit per selling unit. Unverified."))

    def forecast(self):
        from .inventory_balance_replay import reference, replay
        from .inventory_forecast import signature
        panels, perf = {}, {}
        for dataset in ("set-c", "set-a", "test-shop"):
            doc = self.read("forecast-"+dataset+"-results")
            meta = self.verify_index("forecast-"+dataset, signature=signature())
            require(all(meta[k] == doc[k] for k in ("signature", "version", "sha256", "source", "dataset"))
                    and doc["source"] == self.indexes[dataset] and
                    doc["signature"]["protocol"] == checksum(CONFIG/"inventory-forecast-v1.json"),
                    "Inconsistent forecast sources")
            perf[dataset] = doc["performance"]
            by_horizon = defaultdict(list)
            for fold in doc["folds"]:
                require(fold["lastTrainingOutcome"] <= fold["firstOrigin"] and
                        all(m["cutoff"] <= fold["firstOrigin"] for m in fold["models"]), "Training cut")
                by_horizon[fold["horizon"]].append(fold)
            panels[dataset] = dict(**pick(doc, "signature version sha256 source latentDemand"),
                                   horizons={h: forecast_horizon(v) for h, v in by_horizon.items()})
        self.measured["forecast"] = perf
        transfer = self.read("weekly-transfer")
        require(transfer["signature"] == signature() and transfer["source"]["source"] == self.indexes["test-shop"] and
                transfer["target"] == self.indexes["set-a"], "Transfer mismatch")
        interval = self.interval_forecast()
        # The preregistered missing-outcome study pins the exact first publication.
        # Keep the live SQLite provenance separately after a complete parity check.
        _, sealed = reference()
        self.interval_replay = replay()
        active = self.interval_replay["current"]
        require(active["sha256"] == self.indexes["balance-set-d"] and
                active["contract"]["origins"] == self.indexes["balance-features"] and
                rounded(interval) == {**sealed, **active}, "Different interval forecast results")
        self.save("forecasting_results", dict(status="EXPLORATORY", panels=panels, transfer=transfer, intervalRisk=sealed,
                  scope="Observed sales and next-period proxy labels. Risk metrics by fold. No latent demand labels. "
                        "Sales summary pools errors across folds on shared support. Cohorts use rolling-supported pairs per "
                        "method and may overlap. See fold-level MASE scales, counts, quantiles and censoring."))

    def interval_forecast(self):
        from .inventory_balance import INDEX, signature
        from .inventory_balance_features import NAME, feature_contract
        source = self.indexes["set-d"]
        origins = self.verify_index(NAME, contract=feature_contract(source))
        index = self.verify_index(INDEX, contract=signature(source, origins["sha256"]))
        study = self.read(INDEX+"-results")
        extraction = self.read("balance-extraction")
        pooled, folds = study["pooled"], study["folds"]
        require(all(study[k] == v for k, v in index.items()) and
                extraction["index"] == origins["sha256"] and extraction["source"] == source and
                extraction["accepted"] == origins["rows"] == study["support"]["verifiedAgainstSQL"] and
                sum(f["origins"] for f in folds) == index["rows"] == pooled["origins"] and
                [f["modelId"] for f in folds] == index["models"], "Stale Set D scores")
        for part in [*folds, pooled]:
            if "fit" in part:
                fit = part["fit"]
                require(fit["trainingCutoff"] <= fit["calibrationCutoff"] <= fit["first"] and
                        fit["historical"]["last"] < fit["first"], "Future calibration")
            require(part["evaluated"] + part["negative"] + part["missing"] == part["origins"],
                    "Wrong population for balance forecast")
            for name, metrics in part["metrics"].items():
                require(metrics["n"] == part["evaluated"] and
                        metrics["tp"] + metrics["fp"] == metrics["alerts"], "Invalid balance metrics")
                for budget in part["workloads"][name]:
                    require(budget["selected"] == budget["hit"] + budget["false"] + budget["unknown"] and
                            budget["selected"] <= budget["budget"]*budget["eligibleStoreDays"],
                            "Invalid workload for balance forecast")
        self.measured["balanceOrigins"] = extraction
        self.measured["balanceForecast"] = study.pop("performance")
        return study

    def policies(self):
        protocol = checksum(CONFIG/"inventory-policy-p5-v1.json")
        from .inventory_policy import frozen
        selection = frozen()
        require(selection == self.read("p5-selection") and selection["protocol"] == protocol, "Selection changed")
        diagnostics = self.read("development-diagnostics")
        plan = json.loads((CONFIG/"inventory-policy-p5-v1.json").read_bytes())
        require(self.sources["development-diagnostics"] == plan["diagnosticSha256"], "Diagnosis changed")
        windows = {}
        for name, dates in plan["intervals"].items():
            doc = self.read("p5-"+name)
            block = doc["block"]
            require([block["first"], block["last"]] == dates and doc["protocol"] == protocol and
                    doc["default"] == "P0" and doc["code"] == selection["code"], "Policy study changed")
            if name != "development":
                idx = self.verify_index("policy-"+name, code=selection["code"], protocol=protocol, window=name)
                require(doc["selected"] == selection["selected"] and
                        idx["reportSha256"] == self.sources["p5-"+name] and
                        set(doc["budgets"]) == {"10", "5", "20"}, "Stale allocation index")
            else:
                require(all(doc["budgets"]["10"]["total"][arm] == row
                            for arm, row in diagnostics["total"].items()), "Development baselines differ")
            self.measured["policy-"+name] = {**doc["performance"],
                                             "prepareSeconds": block["prepareSeconds"],
                                             "forecastSeconds": block["scoreSeconds"]}
            windows[name] = dict(block=block, originalK10Trace=doc["originalK10Trace"],
                                 budgets={k: policy_budget(k, row) for k, row in doc["budgets"].items()})
        self.save("policy_p5_results", dict(protocol=protocol, implementation=selection["code"],
                  selected=selection["selected"], release="RETROSPECTIVE_ONLY", confirmation=plan["confirmation"],
                  default="P0", windows=windows, statistics=plan["statistics"],
                  unit="Counts by eligible store-day. Paired intervals in events per store-day. Cohort dimensions "
                       "overlap. Within a dimension, all groups shown except category3, where the largest groups "
                       "by episodes and both extremes of the early delta are retained. Day-end measures are diagnostic.",
                  developmentExamples={k: pick(v, "store sku date threshold") for k, v in diagnostics["examples"].items()
                                       if k.startswith(("P3_", "P4_"))}))

    def finish(self):
        self.save("stage_timings", self.measured)
        require(self.outputs["forecasting_results.json"] == self.interval_replay["frozen"]["forecast"],
                "Published forecast changed. Use a new study version.")
        self.save("study_inputs", dict(externalStudySHA256=self.sources, outputs=self.outputs, indexes=self.indexes,
                                      intervalReplay=self.interval_replay))
        print(json.dumps(self.outputs, indent=2))


def pooled(metrics):
    values = [r for r in metrics if r.get("n", 0)]
    n = sum(m["n"] for m in values)
    if not n:
        return {"n": 0}
    total = sum(m["totalObserved"] for m in values)
    low, high = (sum(m[k] for m in values) for k in ("belowObservedUnits", "aboveObservedUnits"))
    return dict(n=n, observed=total, mae=(low+high)/n,
                rmse=math.sqrt(sum(m["rmse"]**2*m["n"] for m in values)/n),
                wape=(low+high)/total if total else None, meanBias=(high-low)/n, shortUnits=low, surplusUnits=high)


def risk_fold(risk):
    if risk is None:
        return None
    def compact(row):
        return {k: v for k, v in row.items() if k != "reliability"} if row else None
    return dict(**pick(risk, "target fit calibration firstCalibration"), model=risk["model"],
                priorRate=compact(risk["priorRate"]), empiricalDepletion=compact(risk["empiricalDepletion"]),
                platt={**pick(risk["platt"], "status slope intercept"), "metrics": compact(risk["platt"].get("metrics"))},
                cohorts={k: pick(v, "n positives precision recall f1 prAuc brier") for k, v in risk["cohorts"].items()})


def forecast_horizon(group):
    models = list(group[0]["onCommonSupport"])
    fold_rows = []
    for g in group:
        require(all(m["n"] == g["commonN"] for m in g["onCommonSupport"].values()), "Unequal common support")
        row = pick(g, "firstOrigin lastOrigin lastTrainingOutcome train origins stores products withOutcome commonN scale "
                      "predictionIntervals topGain")
        row["sales"] = {name: pick(v, "n mae rmse wape masePooled meanBias") for name, v in g["onCommonSupport"].items()}
        row["availableN"] = {name: v["n"] for name, v in g["onAvailableSupport"].items()}
        row["risk"] = risk_fold(g.get("risk"))
        row["modelSHA256"] = {m["objective"]: m["sha256"] for m in g["models"]}
        if g.get("censoring"):
            row["censoring"] = g["censoring"]
        fold_rows.append(row)
    names = sorted({k for g in group for k in g["cohorts"]})
    cohort = {}
    for key in names:
        source = [r["cohorts"][key] for r in group if key in r["cohorts"]]
        cohort[key] = {m: pick(pooled(s[m] for s in source), "n wape mae rmse")
                       for m in source[0] if m in ("rolling", "lightgbmPoisson", "q50", "hurdle", "masked20")}
    return dict(common={m: pooled(r["onCommonSupport"][m] for r in group) for m in models},
                cohorts=cohort, folds=fold_rows)


def policy_budget(k, data):
    conditions = data["checks"]
    require(not any(conditions[q] for q in ("duplicateCredits", "overBudget", "incompleteIssued")) and
            (k != "10" or conditions["originalTraceParity"] == conditions["lockedEpisodeParity"] == "PASS"),
            "Dispatch violation")
    totals = data["total"]
    candidate = "P5" if "P5" in totals else "P5D"
    for r in totals.values():
        require(r["issued"] == r["early"] + r["near"] + r["false"] and
                r["early"] == r["lead2"]+r["lead3"] and r["issued"] <= int(k)*r["storeDays"],
                "Inconsistent policy totals")
    paired = data["paired"][candidate]
    out = dict(**pick(data, "stores total checks trace"), criteria=paired["criteria"],
               paired={ref: paired[ref] for ref in ("P0", "P3")})
    if k != "10":
        return out
    out["baselineContrasts"] = {arm: data["paired"][arm]["P0"] for arm in ("P3", "P4")}
    out["calibration"] = data["calibration"]
    out["weeks"] = {key: dict(threshold=v["threshold"], arms={arm: pick(m, "early near false morningLost")
                    for arm, m in v["arms"].items() if arm in ("P0", "P3", "P4", candidate)})
                    for key, v in data["weeks"].items()}
    for key, rows in data["cohorts"].items():
        compare = lambda row: row["arms"][candidate]["early"]-row["arms"]["P0"]["early"]
        keys = list(rows)
        if key == "category3":
            order = sorted(keys, key=lambda x: compare(rows[x]))
            keys = sorted(set(order[:3]+order[-3:]+sorted(keys, key=lambda x: -rows[x]["arms"]["P0"]["episodes"])[:5]))
        out.setdefault("cohorts", {})[key] = {key2: dict(n=rows[key2]["n"],
            **{arm: [v["early"], v["false"], v["morningLost"], v["earlyToNear"]]
               for arm, v in rows[key2]["arms"].items() if arm in ("P0", "P3", "P4", candidate)}) for key2 in keys}
    out["cohortColumns"] = ["early", "false", "morningLostVsP0", "earlyToNearVsP0"]
    out["hourly"] = {arm: {h: [r[k] for k in ("issued", "early", "near", "false", "held", "exhaustedHere")]
                            for h, r in hour.items()} for arm, hour in data["hourly"].items()
                     if arm in ("P0", "P3", "P4", candidate)}
    out["hourlyColumns"] = ["issued", "early", "near", "false", "held", "exhaustedHere"]
    return out


if __name__ == "__main__":
    reserve(20_000_000)
    job = Export()
    job.reconstruction()
    job.simulation()
    job.forecast()
    job.policies()
    job.finish()
