"""Small, independently licensed on-hand panels. No store join or hourly label inference."""
import json
import os
from pathlib import Path
import shutil
import tempfile
from urllib.parse import urlsplit
import urllib.request

from .freshretail import REPO, require, sha
from .retail_study import external, guard

MANIFEST = REPO / "configs/research/retail-stock-daily-v1.json"
SOURCE = json.loads(MANIFEST.read_bytes())
BUDGET = json.loads((REPO / "configs/storage/project-datasets.json").read_bytes())
FILES = {"set-c/daily.parquet", "set-d/sales.parquet", "set-d/stock.parquet"}


def daily_root():
    root = os.getenv("SMARTSTORE_V3_ROOT", "D:/SmartStore_Datasets/SmartStore-v3")
    return external(Path(root), "SmartStore-v3")


def reserve_addition(root, extra):
    """Charge every logical file in this dedicated flat root, including partial downloads."""
    require(BUDGET["priorAllocation"] == 40_000_000_000 and BUDGET["additionalAllocation"] == 10_000_000_000
            and BUDGET["projectCap"] == BUDGET["priorAllocation"] + BUDGET["additionalAllocation"],
            "Unknown project budget")
    require(isinstance(extra, int) and extra >= 0, "Invalid reservation")
    used = 0
    for p in root.iterdir():
        require(not p.is_symlink() and not p.is_junction() and p.is_file(), "Unexpected storage entry")
        used += p.stat().st_size
    require(BUDGET["priorAllocation"] + used + extra <= BUDGET["projectCap"], "Supplementary budget exceeded")
    require(shutil.disk_usage(root).free >= extra + BUDGET["freeReserve"], "Disk reserve")
    return used


def acquire():
    require(sha(MANIFEST) == "e4b87b1f45c15b6c5de74422d520dd6314dd16ab30750170c30f6df12bf9eb71",
            "Unverified public manifest")
    root = daily_root()
    require({f["name"] for f in SOURCE["files"]} == FILES and len(SOURCE["files"]) == len(FILES)
            and SOURCE["id"] == "LemeBase/hackathon-retail-sets"
            and SOURCE["revision"] == "f7168acf4b6445f95670f30ed3f27ee5357012ee", "Unexpected source")
    paths = {}
    for f in SOURCE["files"]:
        name = f["name"]
        path = root / name.replace("/", "-")
        require(not path.is_symlink() and not path.is_junction(), "Unsafe input")
        if not path.exists():
            reserve_addition(root, f["bytes"])
            url = f"https://huggingface.co/datasets/{SOURCE['id']}/resolve/{SOURCE['revision']}/{name}"
            with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as handle:
                tmp = Path(handle.name)
                with urllib.request.urlopen(url, timeout=90) as stream:
                    require(urlsplit(stream.url).scheme == "https", "Insecure redirect")
                    while chunk := stream.read(1 << 20):
                        guard()
                        require(handle.tell()+len(chunk) <= f["bytes"], "Oversized download")
                        handle.write(chunk)
            require(tmp.stat().st_size == f["bytes"] and sha(tmp) == f["sha256"], "Bad download in quarantine")
            os.link(tmp, path)
            tmp.unlink()
        require(path.is_file() and path.stat().st_size == f["bytes"] and sha(path) == f["sha256"],
                "Changed public file. No replacement allowed.")
        paths[name] = path
    return paths, reserve_addition(root, 0)


def reconcile(sales, stocks):
    """Interval coverage only. An end-of-day count cannot disprove an earlier sale."""
    from bisect import bisect_right
    from collections import defaultdict

    groups = defaultdict(lambda: ([], []))
    for store, sku, channel, start, end, count in stocks:
        starts, spans = groups[(store, sku, channel)]
        require(start <= end and (not spans or spans[-1][0] < start), "Ambiguous inventory interval")
        starts.append(start)
        spans.append((end, count))
    buckets = dict(missing=0, positive=0, zero=0, negative=0)
    for store, sku, channel, date in sales:
        starts, spans = groups.get((store, sku, channel), ([], []))
        i = bisect_right(starts, date) - 1
        if i < 0 or date > spans[i][0]:
            buckets["missing"] += 1
        else:
            count = spans[i][1]
            buckets["negative" if count < 0 else "zero" if count == 0 else "positive"] += 1
    return buckets


def profile():
    import pyarrow as pa
    import pyarrow.compute as pc
    import pyarrow.parquet as pq

    paths, _ = acquire()
    counts = {f["name"]: f["rows"] for f in SOURCE["files"]}
    keys = ["store_id", "article_id"]
    scoped = keys + ["sales_channel"]

    def table(name, columns):
        t = pq.read_table(paths[name], columns=columns)
        require(t.num_rows == counts[name] and not any(c.null_count for c in t.columns), "Daily source drift")
        for k in ("date", "start_date", "end_date"):
            if k in columns:
                t = t.set_column(columns.index(k), k, pc.cast(t[k], pa.date32()))
        return t

    def info(t, date):
        span = pc.min_max(t[date]).as_py()
        return dict(rows=t.num_rows, stores=pc.count_distinct(t[keys[0]]).as_py(),
                    articles=pc.count_distinct(t[keys[1]]).as_py(), first=str(span["min"]), last=str(span["max"]))

    def rows(t):
        return zip(*(c.to_pylist() for c in t.columns), strict=True)

    def count(mask):
        return pc.sum(mask).as_py()

    c = table("set-c/daily.parquet", keys + ["date", "units", "on_hand", "is_audit_anomaly"])
    require(c.group_by(keys + ["date"]).aggregate([]).num_rows == c.num_rows, "Ambiguous daily balance")
    zero = pc.equal(c["on_hand"], 0)
    daily = dict(**info(c, "date"), auditFlags=count(c["is_audit_anomaly"]), zeroOnHand=count(zero),
                 zeroOnHandWithSales=count(pc.and_(zero, pc.greater(c["units"], 0))))
    del c
    sales = table("set-d/sales.parquet", scoped + ["date", "units"])
    stocks = table("set-d/stock.parquet", scoped + ["start_date", "end_date", "on_hand"])
    days = sales.group_by(scoped + ["date"]).aggregate([])
    ordered = stocks.sort_by([(col, "ascending") for col in scoped + ["start_date"]])
    coverage = reconcile(rows(days), rows(ordered))
    require(sum(coverage.values()) == days.num_rows, "Sales day coverage")
    return dict(mode="RESEARCH_ONLY", source=SOURCE["id"], revision=SOURCE["revision"],
                fileBytes=sum(p.stat().st_size for p in paths.values()), rows=sum(counts.values()),
                dailyC=daily, salesD=info(sales, "date"), stockD=dict(**info(stocks, "start_date"),
                negative=count(pc.less(stocks["on_hand"], 0)), zero=count(pc.equal(stocks["on_hand"], 0))),
                salesKeysD=days.num_rows, intervalCoverageD=coverage, hourlyLabels=False)
