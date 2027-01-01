"""Check each shared-reducer result against independent integer arithmetic on the pinned tables."""
from __future__ import annotations

from collections import Counter
from contextlib import closing
import datetime as dt
import hashlib
import json
import math
import sqlite3
import statistics
import subprocess
import time

from packages.dataset_manifest import inventory_commercial as source
from packages.dataset_manifest.freshretail import REPO
from packages.dataset_manifest.inventory import require, reserve, study_root
from .inventory_commercial import contract
from .inventory_index import checked_artifact
from .inventory_summary import Export, pick

DRIVER = "scripts/stream_inventory_commercial.mjs"
CODE = (DRIVER, "packages/dataset_validation/inventory_commercial_study.py",
        "packages/dataset_manifest/inventory_commercial.mjs", "packages/dataset_manifest/inventory_reader.mjs",
        "packages/contracts/inventory_observation.mjs", "packages/contracts/inventory_source.mjs",
        "packages/contracts/evidence_state.mjs", "packages/retail_dashboard/inventory_ledger.mjs",
        "packages/retail_dashboard/evidence_state_reducer.mjs", "packages/retail_dashboard/evidence_state_engine.mjs",
        "packages/retail_dashboard/inventory_decision.mjs", "packages/retail_dashboard/inventory_commercial_api.mjs")


def implementations():
    return {path: hashlib.sha256((REPO/path).read_bytes().replace(b"\r\n", b"\n")).hexdigest() for path in CODE}


def source_tables(path):
    with closing(sqlite3.connect(path.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        calendar = {}
        for w, date, csv_date, start, end, deferred in db.execute("SELECT * FROM periods ORDER BY week"):
            day = dt.date.fromisoformat
            calendar[w] = (day(date), day(start), csv_date == date == end and not deferred)
        claims = {}
        for region, grain, week, field, line, value, _, corroborated in db.execute("SELECT * FROM quantities"):
            require(type(value) is int and value == corroborated, "Reassess the archive before arithmetic")
            key = region, grain.upper().replace(" ", "_"), week
            claims.setdefault(key, {})[field] = (value, line)
    return calendar, claims


def verify(rows, calendar, claims, plan):
    """No use of the candidate residual, decision or eligibility to define the reference."""
    special = plan["calendarSensitivity"]
    final = special["combined"]
    expect = {(*key, False) for key in claims} | {(*key, True) for key in claims if key[2] == final}
    require(len(rows) == len(expect), "Wrong number of projections")
    step = plan["method"]["displayStepTonnes"]

    def accepted(w):
        end, start, valid = calendar[w]
        return valid and start <= end and (w == 1 or (start-calendar[w-1][0]).days == 1)

    for row in rows:
        region, product, w, combined = (row[k] for k in ("region", "commodity", "week", "combined"))
        expect.remove((region, product, w, combined))
        prior = special["openingWeek"] if combined else w-1
        now = claims[region, product, w]
        lines = [ref for _, ref in now.values()]
        opening = None
        if prior:
            amount, line = claims[region, product, prior]["Stocks"]
            lines.append(line)
            if accepted(prior) and (calendar[w][1]-calendar[prior][0]).days == 1:
                opening = amount
        if combined:
            end, start, valid = calendar[w]
            require(w == final and valid and start.isoformat() == special["start"] and
                    end.isoformat() == special["end"] and not calendar[special["deferred"]][2] and
                    opening is not None, "Invalid combined period")
        held = not combined and not accepted(w)
        stock, received, sent = (None if held else now[k][0] for k in ("Stocks", "Deliveries", "Shipments"))
        delta = stock-opening if not held and opening is not None else None
        net = None if held else received-sent
        residual = None if delta is None else stock - (opening + received - sent)
        mask_in = None if delta is None else stock - (opening - sent)
        mask_out = None if delta is None else stock - (opening + received)
        comparison, reason, action = "EXACT", None, None
        status = "PARTIAL" if delta is not None else "NO_ADJACENT_BALANCE"
        if held:
            status = comparison = "HOLD_FOR_REVIEW"
            reason, action = "CONFLICTING_INVENTORY_SOURCES", "INSPECT_DATA_CONFLICT"
        elif not prior:
            comparison = "NO_OPENING"
        elif opening is None:
            comparison = "OPENING_UNVERIFIED"
            reason, action = "INCOMPLETE_FLOW", "CHECK_INVENTORY_RECORD"
        elif abs(residual) > 2*step:
            comparison, action = "OUTSIDE_ROUNDING", "CHECK_INVENTORY_RECORD"
            reason = "INVENTORY_DROP_UNEXPLAINED" if residual < 0 else "INVENTORY_INCREASE_UNEXPLAINED"
        elif residual:
            comparison = "WITHIN_ROUNDING"
        expected = dict(comparison=comparison, opening=opening, closing=stock, receipts=received,
                        dispatch=sent, delta=delta, net=net, residual=residual, maskedReceipt=mask_in,
                        maskedDispatch=mask_out, action=action, reason=reason, status=status, bound=step*2,
                        lines=sorted(lines))
        require(all(type(row[k]) is type(v) and row[k] == v for k, v in expected.items()),
                f"Unreconciled projection for {region} {product} {w} combined={combined}")
    require(not expect, "Missing comparison")


def describe(rows, field="residual"):
    values = [r[field] for r in rows]
    if not values:
        return dict(n=0)
    absolute = sorted(map(abs, values))
    return dict(n=len(values), exact=absolute.count(0), sumSigned=sum(values), sumAbsolute=sum(absolute),
                meanAbsolute=sum(absolute)/len(values), medianAbsolute=statistics.median(absolute),
                p95Absolute=absolute[math.ceil(len(absolute)*0.95)-1], maxAbsolute=absolute[-1])


def cohort(rows):
    x = describe(rows)
    if rows:
        x.update(withinNonzero=sum(0 < abs(r["residual"]) <= r["bound"] for r in rows),
                 above=sum(r["residual"] > r["bound"] for r in rows),
                 below=sum(r["residual"] < -r["bound"] for r in rows))
    return x


def population(rows):
    eligible = [r for r in rows if r["residual"] is not None]
    active = [r for r in eligible if r["receipts"] or r["dispatch"]]
    unchanged = [r for r in eligible if not r["receipts"] and not r["dispatch"]]
    groups = {key: {value: cohort([r for r in eligible if r[key] == value])
                    for value in sorted({r[key] for r in rows})} for key in ("region", "commodity")}
    arms = {"netChangeOnly": "delta", "withoutReceipts": "maskedReceipt",
            "withoutDispatch": "maskedDispatch", "bothReported": "residual"}
    controls = {key: {arm: describe(subset, col) for arm, col in arms.items()}
                for key, subset in (("all", eligible), ("positiveMovement", active))}
    contrast = {}
    for arm, col in arms.items():
        if col == "residual":
            continue
        diff = [abs(r[col])-abs(r["residual"]) for r in eligible]
        contrast[arm] = dict(bothSmaller=sum(d > 0 for d in diff), same=diff.count(0), bothLarger=sum(d < 0 for d in diff))
    return dict(projected=len(rows), eligibleWeeks=sorted({r["week"] for r in eligible}),
                comparisons=dict(Counter(r["comparison"] for r in rows)),
                work=dict(Counter(r["action"] for r in rows if r["action"])),
                reasons=dict(Counter(r["reason"] for r in rows if r["reason"])),
                roundedZeroCloses=sum(r["closing"] == 0 for r in rows),
                eligible=cohort(eligible), positiveMovement=cohort(active), noReportedMovement=cohort(unchanged),
                by=groups, controls=controls, pairedAbsolute=contrast)


def run():
    reserve(2_000_000)
    start = time.perf_counter()
    doc, plan, _, _ = source.inputs()
    meta, path = checked_artifact(study_root(), source.NAME, {"contract": contract(doc)})
    code = implementations()
    data = json.loads(subprocess.check_output(["node", DRIVER], cwd=REPO, timeout=180))
    clock = time.perf_counter()
    summary, rows = data["summary"], data["rows"]
    require(summary["index"] == meta["sha256"] and summary["uniqueObservations"] == meta["summary"]["matchedCells"]
            and summary["replayedWithDuplicates"] == len(rows) and
            summary["scenarioChecks"] == sum(r["residual"] is not None for r in rows), "Inconsistent population")
    verify(rows, *source_tables(path), plan)
    independent = time.perf_counter()-clock
    ordinary, contrast = (population([r for r in rows if r["combined"] is flag]) for flag in (False, True))
    require(implementations() == code and checked_artifact(study_root(), source.NAME, {"contract": contract(doc)})[0] == meta,
            "Source changed during comparison")
    report = dict(schema="inventory.commercial.study.1", classification="EXPLORATORY",
                  evidence="RETROSPECTIVE_ONLY", scope=doc["configuration"], citation=doc["citation"],
                  terms=doc["licenceScope"], knowledgeDate=doc["verifiedOn"], inputs=meta["contract"],
                  implementations=code, coverage=meta["summary"], reduction=summary, crosschecked=len(rows),
                  unit="tonne", sensitivity=plan["method"]["uncertainty"], ordinary=ordinary, combined=contrast,
                  combinedDefinition=plan["calendarSensitivity"], verificationSeconds=independent,
                  wallSeconds=time.perf_counter()-start, controlsStatus="SIMULATION_ONLY",
                  notes=["Outside the conditional bound is a review candidate only. Three other flows remain unknown.",
                         "No-movement rows include reporting-grid zeroes. Only a positive published movement enters the active subset.",
                         "Controls retain the same two closing balances. Delta alone is a change, not a known residual.",
                         "Absolute descriptive comparisons are paired within the same period. No demand or loss labels.",
                         "The last 11 days are a separate sensitivity. Do not add them to the ordinary workload.",
                         plan["method"]["limits"]])
    Export().save("commercial_flows", report)
    print(json.dumps(dict(verified=len(rows), reduction=summary,
                          ordinary=pick(ordinary, "eligible positiveMovement work pairedAbsolute"),
                          combined=pick(contrast, "eligible work")), indent=2))


if __name__ == "__main__":
    run()
