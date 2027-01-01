"""Additional morning sessions. The original two-day archive and model stay read-only."""
from __future__ import annotations

import json
import re
import time

from . import inventory_nhi as feed
from .inventory import check, daily_root, guard, require, reserve, sha, study_root

PROTOCOL = feed.PROTOCOL.with_name("inventory-nhi-transfer-protocol-v1.json")
PIN = "51f56dca7e5ae35c086b26183e2c800ca0a1d6c7c422ceac15992c5fe99056aa"
MANIFEST = PROTOCOL.with_name("inventory-nhi-transfer-v1.json")
MANIFEST_PIN = "54fda055cb30043f1fdef1ab95015e05c6981b041b1a91ef7607d7bffd6a8b8a"


def plan():
    require(sha(PROTOCOL) == PIN, "Unrecognized NHI transfer protocol")
    doc = json.loads(PROTOCOL.read_bytes())
    for name, sig in doc["sourceSHA256"].items():
        if name.startswith(("packages/", "configs/")) or name.endswith("inventory_reminder_metrics.mjs"):
            require(feed.digest((feed.REPO/name).read_bytes().replace(b"\r\n", b"\n")) == sig,
                    "NHI study code differs from registration")
    return doc


def verify_day(day, session, spec):
    """Resolve every posted revision to its first identical reading within this one session."""
    rows = session["publications"]
    chain = feed.digest("".join(r["commit"] + "@" + r["published"] + "\n" for r in rows).encode())
    files = {v["frame"]: v for v in session["files"]}
    require(len(rows) == 61 and len(files) == len(session["files"]) and day == spec["date"] and
            chain == spec["chain"] and rows[0]["commit"] == spec["first"] and
            rows[-1]["commit"] == spec["last"], "Different archive chain")
    expanded = []
    for i, r in enumerate(rows):
        frame = r["frame"]
        posted = r["published"]
        require(type(frame) is int and 0 <= frame <= i and frame in files and rows[frame]["frame"] == frame and
                day + "T01:00:00Z" <= posted <= day + "T03:00:59Z" and (i == 0 or posted > rows[i-1]["published"]),
                "Invalid publication or missing source frame")
        f = files[frame]
        instant = f["instant"]
        require(instant[:10] == day and instant <= rows[frame]["published"] and 0 < f["bytes"] <= feed.RAW_LIMIT and
                0 < f["rows"] <= 9000 and 0 < f["projection"]["bytes"] <= feed.OUTPUT_LIMIT and
                all(re.fullmatch("[a-f0-9]{64}", v["sha256"]) for v in (f, f["projection"])) and
                (not i or (instant > expanded[-1]["instant"] if frame == i else frame == rows[i-1]["frame"])),
                "Invalid transfer source time, digest or length")
        name = "nhi-" + day.replace("-", "") + f"-{frame:02d}.csv"
        first = rows[frame]["commit"]
        expanded.append({**f, "commit": first, "published": posted, "url": feed.source_url(first),
                         "projection": {**f["projection"], "name": name}})
    require(set(files) == {p["frame"] for p in rows}, "Unreferenced source file")
    return expanded


def source():
    p = plan()
    require(sha(MANIFEST) == MANIFEST_PIN, "Unrecognized NHI transfer manifest")
    doc = json.loads(MANIFEST.read_bytes())
    registered = {v["date"]: v for v in p["dates"]}
    require(doc["protocol"] == PIN and list(doc["days"]) == list(registered) and
            all(doc[k] == p[k] for k in ("attribution", "license", "revision", "publisher", "source")) and
            doc["configuration"] == feed.source()["configuration"], "Different feed or transfer dates")
    return doc, {k: verify_day(k, v, registered[k]) for k, v in doc["days"].items()}


def prepare(download):
    _, days = source()
    root = daily_root()
    files = [f for rows in days.values() for i, f in enumerate(rows) if i == f["frame"]]
    missing = [f for f in files if not (root/f["projection"]["name"]).exists()]
    require(download or not missing, "Missing transfer inputs. Use npm run retail:inventory:transfer -- prepare")
    before = reserve(sum(f["projection"]["bytes"] for f in missing), raw=True)
    started = time.perf_counter()
    transferred = 0
    for f in files:
        guard()
        spec = f["projection"]
        path = root/spec["name"]
        require(not path.is_symlink() and not path.is_junction(), "Linked transfer input")
        if not path.exists():
            require(download, "Missing transfer input")
            raw = feed.fetch(f["commit"], f["bytes"])
            if len(raw) != f["bytes"] or feed.digest(raw) != f["sha256"]:
                # Only quarantine a digest. The original contains contact details.
                from packages.dataset_validation.inventory_index import publish
                publish(study_root()/("quarantine-nhi-"+feed.digest(raw)+".json"),
                        dict(bytes=len(raw), sha256=feed.digest(raw), file=spec["name"], retained=False))
                raise ValueError("Unverified transfer source")
            data, rows, instant = feed.project(raw, f["published"])
            require(rows == f["rows"] and instant == f["instant"] and len(data) == spec["bytes"],
                    "Invalid transfer projection")
            feed.put_projection(path, data, spec["sha256"])
            transferred += len(raw)
        check(path, spec)
    return dict(files=len(files), reused=len(files)-len(missing), transferred=transferred,
                seconds=time.perf_counter()-started, preflight=before)
