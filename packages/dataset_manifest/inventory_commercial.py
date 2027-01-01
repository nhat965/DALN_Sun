"""CGC annual public release and the matching noncommercial archive checks."""
from __future__ import annotations

import json
from pathlib import Path
import time
import zipfile

from .freshretail import REPO
from .inventory import _download_fixed, check, daily_root, guard, require, reserve, sha

SOURCE = REPO / "configs/research/inventory-commercial-flow-v1.json"
PROTOCOL = SOURCE.with_name("inventory-commercial-flow-study-v1.json")
PIN = "3993e36294e0220fb75933ed73faf54d71a4866de0d2be4b7bfd8f8f4cf59e70"
NAME = "cgc-primary"


def register():
    require(sha(SOURCE) == PIN, "Changed commercial source")
    doc = json.loads(SOURCE.read_bytes())
    require(sha(PROTOCOL) == doc["protocol"], "Changed flow comparison")
    plan = json.loads(PROTOCOL.read_bytes())
    schedule = doc["weeks"]
    require(doc["id"] == plan["id"] == NAME and doc["file"]["sha256"] == plan["csvSha256"]
            and doc["file"]["sourceId"] == plan["resource"]
            and doc["archiveCalendar"]["metadataSha256"] == plan["calendarSha256"]
            and doc["configuration"]["displayStepTonnes"] == plan["method"]["displayStepTonnes"]
            and doc["termsUrl"] == plan["archiveCheck"]["terms"]
            and [row["week"] for row in schedule] == list(range(1, 53))
            and len({r["sha256"] for r in schedule}) == 52, "Unregistered crop year")
    for w in schedule:
        require(w["url"] == plan["archiveCheck"]["urlPattern"].format(week=w["week"])
                and w["bytes"] <= plan["archiveCheck"]["maxBytesEach"]
                and w["name"] == f'cgc-week-2024-25-{w["week"]:02d}.xlsx', "Unregistered week")
    return doc, plan


def check_members(book, spec, bounds):
    """No Excel execution or extraction. Only pinned XML members are parsed."""
    members = book.infolist()
    require(len(members) == spec["items"] <= bounds["maxMembers"]
            and sum(i.file_size for i in members) == spec["unpacked"] <= bounds["maxUnpackedBytesEach"]
            and len(set(book.namelist())) == len(members)
            and all(i.file_size <= bounds["maxMemberBytes"] and not i.flag_bits & 1
                    and i.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                    for i in members), "Invalid archive structure")


def inputs(fetch=False):
    doc, plan = register()
    records = [doc["file"], *doc["weeks"]]
    root = daily_root()
    paths = {r["name"]: root / r["name"] for r in records}
    require(len(paths) == len(records), "Non-unique filenames")
    # Validate every existing input before making even one outbound request.
    pending = []
    for record in records:
        path = paths[record["name"]]
        require(not path.is_symlink() and not path.is_junction() and path.parent == root, "Invalid source path")
        if not path.exists() and fetch:
            pending.append(record)
        else:
            check(path, record)
    size = sum(r["bytes"] for r in pending)
    if pending:
        reserve(size, raw=True)
        for record in pending:
            guard()
            _download_fixed(paths[record["name"]], record, record["url"])
    require(all(paths[k].is_file() for k in paths), "Incomplete flow archive")
    return doc, plan, paths, size


def prepare():
    start = time.perf_counter()
    doc, plan, paths, size = inputs(fetch=True)
    for record in doc["weeks"]:
        with zipfile.ZipFile(paths[record["name"]]) as book:
            check_members(book, record, plan["archiveCheck"])
    return dict(revision=doc["revision"], files=len(paths), downloaded=size, extractionBytes=0,
                seconds=time.perf_counter()-start, storage=reserve(0))
