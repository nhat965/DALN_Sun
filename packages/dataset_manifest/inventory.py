"""Pinned public inventory acquisition. This path never accepts user URLs or archives."""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import tempfile
import time
from urllib.parse import urlsplit
import urllib.request

from .retail_daily import BUDGET, MANIFEST, SOURCE, daily_root, require, reserve_addition, sha
from .retail_study import external, guard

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


def measure(folder):
    size = 0
    for p in folder.iterdir():
        require(not p.is_symlink() and not p.is_junction(), "Linked research output")
        if p.is_dir():
            size += measure(p)
        else:
            require(p.is_file(), "Unexpected research entry")
            size += p.stat().st_size
    return size


def reserve(extra, *, raw=False):
    """The two roots share one supplementary allocation, including interrupted builds."""
    data, study = daily_root(), study_root()
    runs = study.parent if study.parent.name == "inventory-digital-twin-v1" else study
    require(not data.is_relative_to(runs) and not runs.is_relative_to(data), "Use separate input and output roots")
    used = reserve_addition(data, 0) + measure(runs)
    require(type(extra) is int and 0 <= extra <= BUDGET["additionalAllocation"] - used, "Shared budget exceeded")
    free = shutil.disk_usage(data if raw else study).free
    require(free >= extra + BUDGET["freeReserve"], "Disk reserve")
    return dict(charged=used, remaining=BUDGET["additionalAllocation"] - used, free=free)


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


def _download_fixed(path, spec, url):
    """Called only with the URL from an individually pinned source registration."""
    for attempt in range(3):
        reserve(spec["bytes"], raw=True)
        guard()
        # The incomplete payload is isolated from readers even if interrupted mid-write.
        try:
            with tempfile.NamedTemporaryFile(dir=path.parent, prefix="quarantine-", suffix=".part",
                                             delete=False) as handle:
                tmp = Path(handle.name)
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
            if attempt == 2:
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
