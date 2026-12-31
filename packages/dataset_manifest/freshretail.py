"""Pinned aggregate time series. Nothing here accepts a handoff or a client path."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import ssl
import tempfile
import time
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

REPO = Path(__file__).resolve().parents[2]
MANIFEST = REPO / "datasets/manifests/freshretailnet-50k.json"
SOURCE = json.loads(MANIFEST.read_text("utf8"))
TRAIN, EVAL = SOURCE["files"]
REV = SOURCE["revision"]
PAIRS = 50_000
OPEN, CLOSE = SOURCE["clock"]["window"]
HOURS = slice(OPEN, CLOSE)
TRAIN_DAYS = TRAIN["days"]
DAYS = TRAIN_DAYS + EVAL["days"]
IDENTITY = ("city_id", "store_id", "management_group_id", "first_category_id",
            "second_category_id", "third_category_id", "product_id")
TYPES = {
    **dict.fromkeys(IDENTITY, pa.int64()), "dt": pa.string(), "sale_amount": pa.float64(),
    "hours_sale": pa.list_(pa.float64()), "stock_hour6_22_cnt": pa.int32(),
    "hours_stock_status": pa.list_(pa.int64()), "discount": pa.float64(),
    "holiday_flag": pa.int32(), "activity_flag": pa.int32(), "precpt": pa.float64(),
    "avg_temperature": pa.float64(), "avg_humidity": pa.float64(), "avg_wind_level": pa.float64(),
}
# One packed day. Node reads little-endian values using the versioned exchange.
DAY = np.dtype([("sale", "<f8", 24), ("stock", "u1", 24), ("activity", "u1"),
                ("discount", "<f8"), ("holiday", "u1")])
EXCHANGE = "freshretailnet.hourly.v1"
RISK_FORMAT = "freshretailnet.risk.v1"
# Isolated external research staging only. No changes to the canonical or PhysicalAI budget.
STAGING_LIMIT = 2_000_000_000
RESERVE = 1_500_000_000


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                     allow_nan=False).encode("utf8")).hexdigest()


def public_root():
    path = Path(os.getenv("SMARTSTORE_PUBLIC_RETAIL_ROOT", "D:/SmartStore_Datasets/FreshRetailNet-50K"))
    require(path.is_absolute() and path.name == "FreshRetailNet-50K", "Use a dedicated absolute FreshRetailNet-50K root")
    require(path.resolve() == path and not path.is_relative_to(REPO), "External non-linked dataset root required")
    for p in [path, *path.parents]:
        require(not p.is_symlink() and not p.is_junction(), "Linked parent")
        require(not (p / ".git").exists(), "Public staging must be outside Git")
    path.mkdir(parents=True, exist_ok=True)
    return path


def reserve(root, requested):
    # Count only this explicitly designated research staging area, never an owner's other roots.
    total = 0
    for path in root.iterdir():
        require(path.is_file() and not path.is_symlink() and not path.is_junction(), "Unexpected staging entry")
        total += path.stat().st_size
    require(total + requested <= STAGING_LIMIT, "External staging budget exceeded")
    require(shutil.disk_usage(root).free >= requested + RESERVE, "Insufficient disk reserve")
    return total


def write_json(path, value):
    body = (json.dumps(value, ensure_ascii=False, allow_nan=False, indent=2) + "\n").encode()
    require(not path.is_symlink(), "Unsafe output")
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, suffix=".part") as tmp:
        tmp.write(body)
    os.replace(tmp.name, path)


def verify_file(root, item):
    name = item["split"] + ".parquet"
    path = root / name
    require(path.is_file() and not path.is_symlink() and path.stat().st_size == item["bytes"], "Missing or wrong size: " + name)
    require(sha(path) == item["sha256"], "SHA-256 mismatch: " + name)
    file = pq.ParquetFile(path)
    require(file.metadata.num_rows == item["rows"] == item["days"] * PAIRS, "Unexpected split size")
    require(file.schema_arrow.remove_metadata().equals(pa.schema(TYPES)), "Schema drift: " + name)
    return file


def prepare(root):
    records = []
    for item in SOURCE["files"]:
        name = item["split"] + ".parquet"
        target = root / name
        url = f"https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K/resolve/{REV}/data/{name}"
        require(item["url"] == url and len(REV) == 40, "Unpinned dataset")
        if not target.exists():
            reserve(root, item["bytes"])
            for attempt in range(3):
                try:
                    with urllib.request.urlopen(url, timeout=90, context=ssl.create_default_context()) as response:
                        require(urlsplit(response.url).scheme == "https", "Insecure redirect")
                        with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as tmp:
                            while block := response.read(1 << 20):
                                require(tmp.tell() + len(block) <= item["bytes"], "Oversized download")
                                tmp.write(block)
                    incoming = Path(tmp.name)
                    require(incoming.stat().st_size == item["bytes"] and sha(incoming) == item["sha256"],
                            "Download did not match revision. Retained in quarantine.")
                    # Publish without replacing a concurrently downloaded or historical file.
                    os.link(incoming, target)
                    incoming.unlink()
                    break
                except (TimeoutError, ConnectionError, urllib.error.URLError):
                    if attempt == 2:
                        raise
                    time.sleep(1 + attempt)
        parquet = verify_file(root, item)
        records.append({**item, "rowGroups": parquet.metadata.num_row_groups,
                        "createdBy": parquet.metadata.created_by, "format": parquet.metadata.format_version})
    result = {"dataset": SOURCE["dataset"], "revision": REV, "manifestSha256": sha(MANIFEST),
              "license": SOURCE["license"], "files": records, "fields": {k: str(t) for k, t in TYPES.items()}}
    write_json(root / "verified.json", result)
    return result


def batches(root, include_eval=True, size=256):
    """Yield bounded, independently checked series blocks in publisher row order.

    This revision is pair-major and its splits have identical pair order. Prove both
    before using row offsets. Never sort by an unverified file/arrival convention.
    """
    items = [TRAIN, EVAL] if include_eval else [TRAIN]
    files = [verify_file(root, item) for item in items]
    streams = [f.iter_batches(batch_size=size * spec["days"], use_threads=False)
               for f, spec in zip(files, items, strict=True)]
    seen = set()
    for offset in range(0, PAIRS, size):
        count = min(size, PAIRS - offset)
        scope, arrays, extras = None, [], []
        for stream, item in zip(streams, items, strict=True):
            t = next(stream)
            n = item["days"]
            require(t.num_rows == count * n, "Split alignment")
            require(not any(a.null_count for a in t.columns), "Nulls. Quarantine before modeling.")
            keys = []
            for k in IDENTITY:
                vals = t[k].to_numpy().reshape(count, n)
                require(np.all(vals == vals[:, :1]) and vals.min() >= 0, "Within-pair scope drift")
                keys.append(vals[:, 0])
            identity = np.column_stack(keys)
            if scope is not None:
                require(np.array_equal(scope, identity), "Cross-split pair or category drift")
            scope = identity
            expected = np.datetime64(item["start"]) + np.arange(n)
            actual = t["dt"].to_numpy(zero_copy_only=False).astype("datetime64[D]").reshape(count, n)
            require(np.all(actual == expected), "Missing, repeated or unordered day")
            arr = np.empty((count, n), dtype=DAY)
            for key, field in [("hours_stock_status", "stock"), ("hours_sale", "sale")]:
                col = t[key]
                require(np.all(np.diff(col.offsets.to_numpy()) == 24) and not col.values.null_count, "Invalid hourly list")
                v = col.values.to_numpy().reshape(count, n, 24)
                require(np.all(np.isfinite(v)) and v.min() >= 0 and (field != "stock" or v.max() <= 1),
                        "Unknown stock code or invalid sale")
                arr[field] = v
            for key, field in [("activity_flag", "activity"), ("holiday_flag", "holiday"), ("discount", "discount")]:
                val = t[key].to_numpy().reshape(count, n)
                require(np.isfinite(val).all() and val.min() >= 0 and (field == "discount" or val.max() <= 1),
                        "Invalid covariate")
                arr[field] = val
            require(np.all(arr["stock"][:, :, HOURS].sum(axis=-1) == t["stock_hour6_22_cnt"].to_numpy().reshape(count, n)),
                    "Publisher stockout counter mismatch")
            require(np.allclose(arr["sale"].sum(axis=-1), t["sale_amount"].to_numpy().reshape(count, n),
                                rtol=0, atol=1e-6), "Daily and hourly sales disagree")
            arrays.append(arr)
            extras.append({k: t[k].to_numpy() for k in ("stock_hour6_22_cnt", "sale_amount", "precpt",
                                                         "avg_temperature", "avg_humidity", "avg_wind_level")})
        for key in zip(scope[:, 1], scope[:, 6], strict=True):
            require(key not in seen, "Repeated store/product group")
            seen.add(key)
        yield offset, scope, arrays, extras
    require(len(seen) == PAIRS, "Incomplete series")
