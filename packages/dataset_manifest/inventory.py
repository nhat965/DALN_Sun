"""Pinned public inventory acquisition. This path never accepts user URLs or archives."""
from __future__ import annotations

import http.client
import json
import os
from pathlib import Path
import re
import shutil
import stat
import tempfile
import time
from urllib.parse import urlsplit
import urllib.request

from .retail_daily import BUDGET, MANIFEST, SOURCE, daily_root, require, reserve_addition, sha
from .retail_study import external, guard
from .inventory_writer import hold_writer

WEEKLY = MANIFEST.with_name("inventory-weekly-v1.json")
WEEKLY_SOURCE = json.loads(WEEKLY.read_bytes())
SHOP = MANIFEST.with_name("inventory-test-shop-v1.json")
SHOP_SOURCE = json.loads(SHOP.read_bytes())
PIN = {MANIFEST: "e4b87b1f45c15b6c5de74422d520dd6314dd16ab30750170c30f6df12bf9eb71",
       SHOP: "0dd1f357a1e5f500dc2aaa50649b4ff7afec775ae65081e5b12ad95ed878fed3",
       WEEKLY: "d1598a70c34b3dc314ff46fcc1d9f0313793d0eee6bde5c2679341a2e4f91ba3"}
FILES = {f["name"]: f for source in (SOURCE, WEEKLY_SOURCE, SHOP_SOURCE) for f in source["files"]}
REVISION = SOURCE["revision"]


def study_root():
    path = Path(os.getenv("SMARTSTORE_INVENTORY_ROOT", "D:/SmartStore_Runs/inventory-digital-twin-v1/study"))
    return external(path, "study")


def _walk_size(folder):
    size = 0
    for p in folder.iterdir():
        info = p.stat(follow_symlinks=False)
        require(not stat.S_ISLNK(info.st_mode) and
                not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                "Linked research output")
        if stat.S_ISDIR(info.st_mode):
            size += _walk_size(p)
        else:
            require(stat.S_ISREG(info.st_mode), "Unexpected research entry")
            size += info.st_size
    return size


def measure(folder):
    # A temporary log or capture can vanish between enumeration and stat. Discard
    # the whole partial sum and retry from the root. Never skip individual files.
    for attempt in range(3):
        try:
            return _walk_size(folder)
        except FileNotFoundError:
            if attempt >= 2:
                raise ValueError("Inventory changed repeatedly during measurement") from None
    raise AssertionError("Unreachable scan state")


def prior_floor():
    floor = BUDGET["inventoryPriorLogicalFloor"]
    measured = os.environ.get("SMARTSTORE_INVENTORY_PRIOR_BYTES", "0")
    require(type(floor) is int and floor >= BUDGET["priorAllocation"] and measured.isascii()
            and measured.isdigit() and len(measured) <= 12, "Invalid prior logical bytes")
    return max(floor, int(measured))


def reserve(extra, *, raw=False):
    """The two roots share one supplementary allocation, including interrupted builds."""
    data, study = daily_root(), study_root()
    runs = study.parent if study.parent.name == "inventory-digital-twin-v1" else study
    require(not data.is_relative_to(runs) and not runs.is_relative_to(data), "Use separate input and output roots")
    if extra:
        hold_writer(data, study)
    used = reserve_addition(data, 0) + measure(runs)
    prior = prior_floor()
    remaining = min(BUDGET["additionalAllocation"], BUDGET["projectCap"]-prior) - used
    require(type(extra) is int and 0 <= extra <= remaining, "Shared budget exceeded")
    free = shutil.disk_usage(data if raw else study).free
    require(free >= extra + BUDGET["freeReserve"], "Disk reserve")
    return dict(charged=used, remaining=remaining, free=free, prior=prior, accounted=prior+used,
                supplementalRemaining=BUDGET["additionalAllocation"] - used)


def validate_sources():
    require(all(sha(p) == sig for p, sig in PIN.items()), "Inventory manifest changed")
    require(len(FILES) == 7 and all(s["revision"] == REVISION and s["id"] == SOURCE["id"]
            and s["license"] == "CC-BY-4.0" and s["source"] == SOURCE["source"]
            for s in (SOURCE, WEEKLY_SOURCE, SHOP_SOURCE)),
            "Unexpected public release")


def check(path, spec):
    require(not path.is_symlink() and not path.is_junction() and path.is_file()
            and path.stat().st_size == spec["bytes"] and sha(path) == spec["sha256"],
            "Input missing or changed. Isolate the file for review. No replacement allowed.")


def download(path, spec):
    validate_sources()
    require(FILES.get(spec["name"]) == spec, "Unregistered inventory input")
    url = f"{SOURCE['source']}/resolve/{REVISION}/{spec['name']}"
    _download_fixed(path, spec, url)


def _stream_chunked(handle, spec, url):
    """Continue the same quarantine file after a transient error. No partial body is published."""
    size = spec["bytes"]
    deadline = time.monotonic() + 2400
    while handle.tell() < size:
        first = handle.tell()
        last = min(first + (32 << 20), size) - 1
        for attempt in range(3):
            guard()
            pos = handle.tell()
            require(time.monotonic() < deadline and first <= pos <= last, "Interrupted archive transfer")
            req = urllib.request.Request(url, headers={"Range": f"bytes={pos}-{last}",
                                                      "User-Agent": "SmartStore/1.0 (public research)"})
            try:
                with urllib.request.urlopen(req, timeout=60) as response:
                    require(urlsplit(response.url).scheme == "https", "Insecure transport")
                    # A proxy may return a cached range, omit Content-Length, or send a full response.
                    # Check boundaries *before* writing even one byte. Never append the wrong segment.
                    if (response.status != 206 or
                            response.headers.get("Content-Range") != f"bytes {pos}-{last}/{size}" or
                            response.headers.get("Content-Length") not in (None, str(last - pos + 1)) or
                            response.headers.get("Content-Encoding", "identity") != "identity"):
                        raise OSError("Unexpected archive range")
                    while handle.tell() <= last:
                        guard()
                        require(time.monotonic() < deadline, "Archive timeout")
                        chunk = response.read(min(1 << 20, last - handle.tell() + 1))
                        if not chunk:
                            raise OSError("Truncated archive range")
                        handle.write(chunk)
                break
            except (OSError, http.client.IncompleteRead):
                if attempt == 2:
                    raise
                time.sleep(2 ** attempt)
        handle.flush()
        reserve(size-handle.tell(), raw=True)


def _prefix(path, spec, name, signature):
    """Resume only an operator-selected interrupted transfer in the same flat input root."""
    require(re.fullmatch(r"quarantine-[a-z0-9_]{8}\.part", name) is not None, "Invalid partial name")
    partial = path.parent / name
    require(not partial.is_symlink() and not partial.is_junction() and partial.is_file()
            and partial.stat().st_nlink == 1 and 0 < partial.stat().st_size <= spec["bytes"]
            and sha(partial) == signature, "Unverified partial prefix")
    return partial


def _download_fixed(path, spec, url, *, chunked=False, resume=None):
    """Called only with the URL from an individually pinned source registration."""
    require(not resume or chunked, "Only ranged acquisitions may resume")
    prefix = _prefix(path, spec, *resume) if resume else None
    attempts = 1 if chunked else 3
    for attempt in range(attempts):
        reserve(spec["bytes"] - (prefix.stat().st_size if prefix else 0), raw=True)
        guard()
        # The incomplete payload is isolated from readers even if interrupted mid-write.
        try:
            with (prefix.open("ab") if prefix else tempfile.NamedTemporaryFile(
                    dir=path.parent, prefix="quarantine-", suffix=".part", delete=False)) as handle:
                tmp = Path(handle.name)
                if chunked:
                    _stream_chunked(handle, spec, url)
                else:
                    start = time.monotonic()
                    with urllib.request.urlopen(url, timeout=45) as response:
                        require(urlsplit(response.url).scheme == "https", "Insecure transport")
                        while chunk := response.read(1 << 18):
                            guard()
                            require(time.monotonic() - start < 120 and handle.tell() + len(chunk) <= spec["bytes"],
                                    "Source exceeded its time or size limit")
                            handle.write(chunk)
                handle.flush()
                os.fsync(handle.fileno())
            check(tmp, spec)
        except (OSError, ValueError) as err:
            if attempt == attempts-1:
                raise ValueError("Unverified download retained in quarantine") from err
            time.sleep(2 ** attempt)
            continue
        try:
            os.link(tmp, path)
        except FileExistsError:
            check(path, spec)
        tmp.unlink()
        return


def inputs(*, fetch=False):
    validate_sources()
    result = {}
    for name, spec in FILES.items():
        path = daily_root() / name.replace("/", "-")
        require(not path.is_symlink() and not path.is_junction(), "Linked input")
        if fetch and not path.exists():
            download(path, spec)
        check(path, spec)
        result[name] = path
    return result


def prepare():
    start = time.perf_counter()
    validate_sources()
    missing = [f for name, f in FILES.items() if not (daily_root() / name.replace("/", "-")).exists()]
    peak = sum(f["bytes"] for f in missing)
    before = reserve(peak, raw=True)
    paths = inputs(fetch=True)
    return dict(revision=REVISION, before=before, downloadBytes=peak, extractionBytes=0,
                seconds=time.perf_counter() - start, after=reserve(0),
                verified={name: sha(path) for name, path in paths.items()})


if __name__ == "__main__":
    print(json.dumps(prepare(), indent=2))
