"""Historical public NHI mask counts. Persist only a narrow facility-level projection."""
from __future__ import annotations

import csv
import datetime as dt
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import re
import tempfile
import time
from urllib.parse import urlsplit
import urllib.request

from .freshretail import REPO, require, sha
from .inventory import check, daily_root, guard, reserve, study_root

PROTOCOL = REPO / "configs/research/inventory-nhi-study-v1.json"
PROTOCOL_PIN = "aa60035ae44a29219b4d76cf5991875c7b203734606096b99931109b9ade05b2"
MANIFEST = PROTOCOL.with_name("inventory-nhi-v1.json")
PIN = "6a4ba9562c4cf0410cc994c070f5f98140676640ed0abed3a032c2c6834440bc"
FIELDS = ("醫事機構代碼", "醫事機構名稱", "醫事機構地址", "醫事機構電話", "成人口罩剩餘數", "兒童口罩剩餘數", "來源資料時間")
TAIPEI = dt.timezone(dt.timedelta(hours=8))
ORIGIN = "https://raw.githubusercontent.com/kiang/pharmacies/"
RAW_LIMIT = 950_000
OUTPUT_LIMIT = 350_000


def digest(data):
    return hashlib.sha256(data).hexdigest()


def plan():
    require(sha(PROTOCOL) == PROTOCOL_PIN, "Study protocol changed")
    return json.loads(PROTOCOL.read_bytes())


def source_url(commit):
    require(re.fullmatch(r"[a-f0-9]{40}", commit), "Invalid archive revision")
    return ORIGIN + commit + "/raw/maskdata.csv"


def alias(code):
    require(re.fullmatch(r"[0-9A-Z]{10}", code), "Missing or invalid facility code")
    return "TW-" + digest(("116285/" + code).encode("ascii"))[:14].upper()


def project(content, published):
    """Original CSV is transient. A record ordinal is 1-based, excluding the header."""
    require(len(content) <= RAW_LIMIT and published.endswith("Z"), "File or timestamp outside protocol")
    archive = dt.datetime.fromisoformat(published)
    table = csv.reader(io.StringIO(content.decode("utf-8-sig"), newline=""), strict=True)
    require(tuple(next(table, ())) == FIELDS, "Unexpected NHI columns")
    seen, stamps, output = set(), set(), bytearray()
    for i, fields in enumerate(table, 1):
        require(len(fields) == len(FIELDS) and i <= 9000, "Unexpected NHI row")
        code = alias(fields[0])
        require(code not in seen, "Ambiguous facility record")
        seen.add(code)
        stamps.add(fields[6].strip())
        require(all(re.fullmatch(r"[0-9]{1,7}", value) for value in fields[4:6]), "Unknown balance")
        output.extend(f"{code},{i},{int(fields[4])},{int(fields[5])}\n".encode("ascii"))
    require(1 <= len(seen) and len(stamps) == 1 and len(output) <= OUTPUT_LIMIT,
            "Unexpected publication, varying source time or output too large")
    local = dt.datetime.strptime(stamps.pop(), "%Y/%m/%d %H:%M:%S").replace(tzinfo=TAIPEI)
    require(local.date() == archive.astimezone(TAIPEI).date() and local <= archive, "Invalid source clock")
    return bytes(output), len(seen), local.astimezone(dt.UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def fetch(commit, size):
    """No archives or cross-host redirects. Bound body bytes even without Content-Length."""
    url = source_url(commit)
    require(0 < size <= RAW_LIMIT, "Oversized NHI input")
    for attempt in range(3):
        guard()
        try:
            start = time.monotonic()
            req = urllib.request.Request(url, headers={"User-Agent": "SmartStore/1.0 (historical public balances)"})
            with urllib.request.urlopen(req, timeout=22) as response:
                host = urlsplit(response.url)
                require(host.scheme == "https" and host.hostname == "raw.githubusercontent.com" and
                        response.url == url and response.status == 200 and
                        response.headers.get("Content-Encoding", "identity") == "identity", "Unexpected archive response")
                raw = response.read(size+1)
            require(time.monotonic()-start < 50 and 0 < len(raw) <= size, "Download timeout or oversize")
            return raw
        except (OSError, http.client.HTTPException) as exc:
            if attempt == 2 or getattr(exc, "code", None) in (401, 403, 404, 429):
                raise ValueError("Pinned public balance file unavailable") from None
            time.sleep(2 ** attempt)


def put_projection(path, data, expected):
    require(path.parent == daily_root() and re.fullmatch(r"nhi-[0-9]{8}-[0-9]{2}\.csv", path.name)
            and len(data) <= OUTPUT_LIMIT and digest(data) == expected, "Invalid minimized balance data")
    require(not path.is_symlink() and not path.is_junction(), "Linked input")
    if not path.exists():
        reserve(len(data), raw=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, prefix="quarantine-", suffix=".part") as f:
            tmp = Path(f.name)
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        require(sha(tmp) == expected, "Projection quarantined")
        os.link(tmp, path)
        tmp.unlink()
    check(path, {"bytes": len(data), "sha256": expected})


def source():
    protocol = plan()
    require(sha(MANIFEST) == PIN, "Intraday manifest changed")
    doc = json.loads(MANIFEST.read_bytes())
    files = {f["frame"]: f for f in doc["files"]}
    require(doc["protocol"] == PROTOCOL_PIN and doc["license"] == protocol["license"] and
            doc["attribution"] == protocol["attribution"] and len(files) == len(doc["files"]) == 83 and
            len(doc["publications"]) == 122, "Unregistered NHI revision")
    last = instant = ""
    for i, event in enumerate(doc["publications"]):
        day = protocol["calendar"]["dates"][i//61]
        frame = event["frame"]
        file = files[frame]
        name = "nhi-" + day.replace("-", "") + f"-{frame%61:02d}.csv"
        require(i//61 == frame//61 and frame <= i and doc["publications"][frame]["commit"] == file["commit"] and
                file["url"] == source_url(file["commit"]) and file["projection"]["name"] == name and
                event["published"][:10] == day and file["instant"] <= event["published"] and
                0 < file["projection"]["bytes"] <= OUTPUT_LIMIT and 0 < file["bytes"] <= RAW_LIMIT and
                last < event["published"] and instant <= file["instant"], "Unexpected balance revision or clock")
        last, instant = event["published"], file["instant"]
        if frame == i:
            file["published"] = last
    return doc


def prepare(download):
    doc = source()
    root = daily_root()
    start = time.perf_counter()
    acquired = reused = 0
    missing = [f for f in doc["files"] if not (root / f["projection"]["name"]).exists()]
    require(download or not missing, "Missing balances. Use npm run retail:inventory:intraday -- prepare")
    reserve(sum(f["projection"]["bytes"] for f in missing), raw=True)
    for file in doc["files"]:
        guard()
        spec = file["projection"]
        path = root / spec["name"]
        if download and not path.exists():
            raw = fetch(file["commit"], file["bytes"])
            if digest(raw) != file["sha256"] or len(raw) != file["bytes"]:
                # Quarantine the fingerprint only. Never retain original contact-bearing material.
                from packages.dataset_validation.inventory_index import publish
                publish(study_root()/("quarantine-nhi-"+digest(raw)+".json"),
                        dict(bytes=len(raw), sha256=digest(raw), file=spec["name"], retained=False))
                raise ValueError("NHI source hash mismatch")
            projection, count, instant = project(raw, file["published"])
            require(count == file["rows"] and instant == file["instant"] and len(projection) == spec["bytes"],
                    "NHI projection differs from qualification")
            put_projection(path, projection, spec["sha256"])
            acquired += len(raw)
        else:
            reused += 1
        check(path, spec)
    return dict(reused=reused, downloadBytes=acquired, seconds=time.perf_counter()-start, files=len(doc["files"]))
