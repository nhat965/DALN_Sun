"""Retrospective sensitivity to panel endpoints, never an input to as-of decisions."""
from collections import Counter, defaultdict
from contextlib import closing
from datetime import date, timedelta
import json
from pathlib import Path
import sqlite3
import time

from packages.dataset_manifest.inventory import FILES, REVISION, guard, require, reserve, sha, study_root
from .inventory_calendar import last_day
from .inventory_index import checked_artifact, contract, publish

WINDOW = 28
SQL = """
WITH observations AS (
  SELECT store,sku,channel,day,line,stock,
    lead(day) OVER (PARTITION BY store,sku,channel ORDER BY day) AS following
  FROM activity
)
SELECT store,sku,channel,day,line,stock,following FROM observations
WHERE following > date(day,'+1 day') OR (following IS NULL AND day < ?)
ORDER BY store,sku,channel,day
"""


def calendar_group(day):
    if day.weekday() != 6:
        return "otherDay"
    return "lastSunday" if day == last_day(day.year, day.month, 6) else "otherSunday"


def summarize(records, end):
    """Group by store and earlier date before splitting by retrospective outcome."""
    records = list(records)
    sizes = Counter((store, day) for store, _, _, day, *_ in records)
    episodes = defaultdict(Counter)
    cohorts = defaultdict(Counter)
    openings = Counter()
    last = Counter()
    example = {}
    widest = 0
    for store, sku, channel, key, line, stock, following in records:
        guard()
        day = date.fromisoformat(key)
        limit = (end - day).days
        days = (date.fromisoformat(following) - day).days - 1 if following else limit
        require(1 <= days <= limit and stock is not None, "Invalid balance gap")
        name = "internal" if following else "rightCensored"
        group = episodes[name]
        size = sizes[store, key]
        group["episodes"] += 1
        group["days"] += days
        group["ageAtLeast28"] += max(0, days - WINDOW + 1)
        group["episodesReaching28"] += days >= WINDOW
        group["episodesAfterZero"] += stock == 0
        group["episodesSharingLastDateInStore"] += size > 1
        part = calendar_group(day + timedelta(days=1))
        group["episodesStartingOnLastSunday"] += part == "lastSunday"
        openings[part] += 1
        group["longestObservedGap"] = max(group["longestObservedGap"], days)
        if following and days > widest:
            widest = days
            example = dict(store=store, product=sku, channel=channel, lastSeen=key, ageDays=days, stock=stock,
                           asOf=(day + timedelta(days=days)).isoformat(), sourceRecordReference=f"set-c/daily.parquet#{line}",
                           postReviewNextRecord=following)
        if not following:
            last[store, key] += 1
        # At each landmark restrict the denominator even when an early return is known.
        # The complete follow-up period is required for positive and negative outcomes alike.
        for age in (1, WINDOW, 90):
            if days < age:
                continue
            for cohort in ("all", "shared" if size >= 2 else "single"):
                ledger = cohorts[f"age{age}_{cohort}"]
                ledger["atRisk"] += 1
                for horizon in (7, 28, 90):
                    if limit >= age + horizon:
                        ledger[f"complete{horizon}"] += 1
                        ledger[f"reportedWithin{horizon}"] += following is not None and days < age + horizon
                    else:
                        ledger[f"shortFollowUp{horizon}"] += 1
    return dict(episodes=episodes, openings=openings, nextReport=cohorts, groupsAtStart=len(sizes),
                sharedGroupsAtStart=sum(n > 1 for n in sizes.values()), longestInternal=example,
                atPanelClose=dict(productCount=last.total(), groups=len(last), stores=len({k[0] for k in last}),
                    sharedGroups=sum(n > 1 for n in last.values()),
                    top=[dict(store=s, lastSeen=d, products=n) for (s, d), n in sorted(
                        last.items(), key=lambda item: (-item[1], item[0]))[:5]]))


def measure():
    start = time.perf_counter()
    meta, path = checked_artifact(study_root(), "set-c", {"contract": contract("set-c")})
    last = meta["summary"]["last"]
    with closing(sqlite3.connect(path.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
        db.executescript("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY;")
        n, known = db.execute("SELECT count(*),count(stock) FROM activity").fetchone()
        require(n == known == FILES["set-c/daily.parquet"]["rows"], "Set C needs one recorded balance per row")
        a, b, c = db.execute("""
          SELECT sum(julianday(d)-julianday(f)+1),sum(julianday(?)-julianday(f)+1),count(*) FROM (
          SELECT min(day) f,max(day) d FROM activity GROUP BY store,sku,channel)
        """, (last,)).fetchone()
        result = summarize(db.execute(SQL, (last,)), date.fromisoformat(last))
        support = Counter()
        for key, products in db.execute("SELECT day,count(*) FROM activity WHERE day<? GROUP BY day", (last,)):
            support[calendar_group(date.fromisoformat(key) + timedelta(days=1))] += products
        openings = result.pop("openings")
        result["nextDayMissing"] = {
            key: dict(previousRecorded=rows, missing=openings[key], share=openings[key]/rows)
            for key, rows in sorted(support.items())
        }
        require(sum(openings.values()) == result["nextReport"]["age1_all"]["atRisk"] and
                all(openings[k] <= support[k] for k in openings), "Unmatched gap counts")
    require(result["episodes"]["internal"]["days"] == a - n and
            result["episodes"]["rightCensored"]["days"] == b - a and c == meta["summary"]["pairs"],
            "Calendar totals disagree")
    return dict(schema="inventory.staleness.1", classification="EXPLORATORY", use="POST_REVIEW_ONLY",
                dataset="set-c", revision=REVISION, index=meta["sha256"], implementation=sha(Path(__file__)),
                sourceRows=n, pairs=c, asOf=last, periods=WINDOW,
                betweenFirstAndLast=dict(days=int(a), coverage=n/a),
                throughPanelClose=dict(days=int(b), coverage=n/b),
                limitations=[
                    "Full-panel diagnostics after inspecting C. Internal gaps end with another report. "
                    "Right-censored gaps run to panel close. Neither active assortment nor outages are verified.",
                    "Age 28 or greater places the last observed balance outside a 28-day inclusive window. "
                    "Shared means at least two series in the same store had the same last report at gap start.",
                    "Next-day comparison counts only dates with a row the day before. Exclude the last panel "
                    "date as a predictor. Count initial missing days once regardless of subsequent gap length.",
                    "One at-risk gap per age reached. At age k count a new report in the next h days only when "
                    "k+h is in the panel. Short follow-up is excluded from both numerator and denominator. "
                    "No observed receipt, business incident, causal attribution or imputation.",
                ], **result, wallSeconds=round(time.perf_counter()-start, 4))


if __name__ == "__main__":
    reserve(100_000)
    doc = measure()
    publish(study_root()/"staleness.json", doc)
    print(json.dumps(doc, indent=2))
