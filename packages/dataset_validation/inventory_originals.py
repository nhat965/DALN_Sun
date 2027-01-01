"""Check LemeBase against the original C/D releases. Aggregate diagnostics only."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from decimal import Decimal
from itertools import zip_longest
import json
from pathlib import Path
import time

import pyarrow as pa
import pyarrow.csv as csv
import pyarrow.parquet as pq

from packages.dataset_manifest.inventory import (
    FILES, MANIFEST, REVISION, _download_fixed, check, daily_root, guard, require, reserve, sha, study_root,
    validate_sources,
)
from .inventory_index import publish

PROTOCOL = MANIFEST.with_name("inventory-originals-v1.json")
PIN = "a75b5f16fc954d9724472c3fcc997546646a9cf26d0da43c163b33cb688ed196"
PLAN = json.loads(PROTOCOL.read_bytes())
DAILY, STOCK, SALES = "set-c/daily.parquet", "set-d/stock.parquet", "set-d/sales.parquet"
SHARED = {"Store": "store_id", "Product No": "article_id", "Product Division": "division",
          "Product Category": "category", "Product Subcategory": "subcategory",
          "Product Segment": "segment", "Sales Channel": "sales_channel"}
FIELDS = {
    DAILY: {"TXN_DT": "date", "STORE": "store_id", "PRODUCT_NO": "article_id", "PRODUCT_DIVISION": "division",
            "PRODUCT_CATEGORY": "category", "PRODUCT_SUBCATEGORY": "subcategory", "PRODUCT_SEGMENT": "segment",
            "QTY_SOLD": "units", "IS_RETURN": "is_return", "QTY_ON_HAND": "on_hand",
            "IS_AUDIT_ANOMALY": "is_audit_anomaly", "STOCK_UNIT_COST_PRICE": "unit_cost",
            "STOCK_UNIT_SELLING_PRICE": "unit_price", "SALES_AMT": "sales_amount", "COGS": "cogs"},
    STOCK: {**SHARED, "Start Date": "start_date", "End Date": "end_date", "Qty on hand": "on_hand",
            "Stocks Selling Amount": "stock_value_at_price", "Cost of Stocks": "stock_value_at_cost",
            "Stock Unit Selling Price": "unit_price", "Stock Unit Cost Price": "unit_cost"},
    SALES: {**SHARED, "Transaction Date": "date", "Is Return": "is_return", "Qty Sold": "units",
            "Sales Amount": "sales_amount", "Cogs": "cogs", "Number of Transactions": "transactions"},
}
CODED = {"division", "category", "subcategory", "segment", "sales_channel"}
DECIMAL = {"on_hand", "units", "is_return", "transactions", "unit_price", "unit_cost", "sales_amount",
           "cogs", "stock_value_at_price", "stock_value_at_cost"}


def verify_inputs(fetch):
    validate_sources()
    require(sha(PROTOCOL) == PIN and PLAN["license"] == "CC-BY-4.0" and
            sha(MANIFEST) == PLAN["derived"]["manifestSha256"] and REVISION == PLAN["derived"]["revision"],
            "Unverified releases")
    root = daily_root()
    files = PLAN["files"]
    for spec in files:
        name = spec["converted"]
        check(root / name.replace("/", "-"), FILES[name])
    missing = [s for s in files if not (root / s["local"]).exists()]
    require(fetch or not missing, "Missing originals. Use retail:inventory:originals -- --fetch.")
    reserve(sum(s["bytes"] for s in missing), raw=True)
    for spec in files:
        path = root / spec["local"]
        require(not path.is_symlink() and not path.is_junction(), "Linked original")
        if fetch and not path.exists():
            _download_fixed(path, spec, spec["url"], chunked=spec["converted"] != DAILY)
        check(path, spec)
    return root


def rows(path, fields):
    """Project only the audited fields. Count every ordinal and never materialize a join."""
    if path.suffix == ".csv":
        stream = csv.open_csv(path, read_options=csv.ReadOptions(use_threads=False),
                              convert_options=csv.ConvertOptions(include_columns=list(fields),
                                  column_types={k: pa.string() for k in fields},
                                  strings_can_be_null=True, null_values=[""]))
    else:
        stream = pq.ParquetFile(path).iter_batches(batch_size=8192, columns=list(fields))
    for batch in stream:
        guard()
        require(all(batch.schema.get_field_index(k) >= 0 for k in fields), "Missing or ambiguous field")
        columns = [batch.column(batch.schema.get_field_index(k)).to_pylist() for k in fields]
        yield from zip(*columns, strict=True)


def money(stock, rate, amount):
    """Use the source decimals. One cent is a tolerance of 0.01 in the published unit."""
    if stock is None or rate is None or amount is None:
        return "missing"
    if not rate:
        return "zeroRate"
    error = abs(stock * rate - amount)
    return "exact" if not error else "withinCent" if error <= Decimal("0.01") else "larger"


def mapping(counts):
    left = Counter(a for a, b in counts)
    right = Counter(b for a, b in counts)
    ambiguous = sum(n for (a, b), n in counts.items() if left[a] > 1 or right[b] > 1)
    return dict(sourceCodes=len(left), convertedCodes=len(right), pairs=len(counts),
                ambiguousRows=ambiguous, bijection=bool(counts) and ambiguous == 0)


def compare(name, original, converted, codes):
    fields = list(FIELDS[name].values())
    changed = dict.fromkeys(fields, 0)
    source_null = Counter()
    converted_null = Counter()
    valuation = defaultdict(Counter)
    signs = Counter()
    mismatched = paired = left_only = right_only = open_ends = 0
    for left, right in zip_longest(original, converted):
        if left is None:
            right_only += 1
            continue
        if right is None:
            left_only += 1
            continue
        paired += 1
        different = False
        for key, a, b in zip(fields, left, right, strict=True):
            if a is None:
                source_null[key] += 1
            if b is None:
                converted_null[key] += 1
            if a is not None and b is not None:
                if key in CODED:
                    codes[key][a, b] += 1
                    continue
                if name != DAILY and key in DECIMAL:
                    # The converted file uses doubles. Compare the canonical decimal
                    # representation, without rounding a discrepancy down to cents.
                    a, b = Decimal(a), Decimal(str(b))
                    require(a.is_finite() and b.is_finite(), "Non-finite quantity")
            if a != b:
                changed[key] += 1
                different = True
        mismatched += different
        if name == STOCK:
            source = dict(zip(fields, left, strict=True))
            open_ends += source["end_date"] == "9999-12-31"
            values = {k: Decimal(source[k]) if source[k] is not None else None for k in DECIMAL if k in source}
            qty = values["on_hand"]
            sign = "unknown" if qty is None else "negative" if qty < 0 else "positive" if qty > 0 else "zero"
            signs[sign] += 1
            for field in ("cost", "price"):
                band = money(qty, values["unit_" + field], values["stock_value_at_" + field])
                valuation[field][band] += 1
                if sign == "negative":
                    valuation[field + "Negative"][band] += 1
    result = dict(paired=paired, sourceOnly=left_only, convertedOnly=right_only, differingRows=mismatched,
                  differingValues=changed, sourceNulls=source_null, convertedNulls=converted_null)
    if name == STOCK:
        result.update(openEnds=open_ends, bySign=signs, valuations=valuation)
    return result


def measure(fetch=False):
    start = time.perf_counter()
    root = verify_inputs(fetch)
    results = {}
    codes = {dataset: defaultdict(Counter) for dataset in ("set-c", "set-d")}
    for spec in PLAN["files"]:
        name = spec["converted"]
        fields = FIELDS[name]
        result = compare(name, rows(root / spec["local"], fields),
                         rows(root / name.replace("/", "-"), fields.values()), codes[spec["dataset"]])
        result.update(source=spec["source"], originalSha256=spec["sha256"],
                      convertedSha256=FILES[name]["sha256"], bytes=spec["bytes"], fields=fields)
        results[name] = result
    mappings = {k: {field: mapping(c) for field, c in pairs.items()} for k, pairs in codes.items()}
    for spec in PLAN["files"]:
        name = spec["converted"]
        item = results[name]
        item["ordinalAgreement"] = (not (item["differingRows"] or item["sourceOnly"] or item["convertedOnly"])
            and item["paired"] == FILES[name]["rows"] and
            all(mappings[spec["dataset"]].get(key, {}).get("bijection", False)
                for key in CODED.intersection(FIELDS[name].values())))
    return dict(schema=PLAN["schema"], scope=PLAN["mode"], classification=PLAN["classification"],
                protocol=PIN, implementation=sha(Path(__file__)), revision=REVISION,
                semantics=[
                    "Ordinal comparison of the projected fields. No relabeling. No independent test set.",
                    "Differing values include null asymmetry. Non-null coded attributes are assessed separately, "
                    "jointly across sales and stock for D. Ambiguity invalidates both ordinal links.",
                    "For signed stock, exact and withinCent (0 < absolute difference <= 0.01) are disjoint. "
                    "Zero rates and missing values are untestable. Do not infer missing costs or physical units.",
                ], files=results, mappings=mappings, secondsIncludingVerification=round(time.perf_counter()-start, 3))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fetch", action="store_true")
    options = parser.parse_args()
    reserve(1_000_000)
    report = measure(options.fetch)
    publish(study_root() / "originals.json", report)
    print(json.dumps(report, indent=2))
