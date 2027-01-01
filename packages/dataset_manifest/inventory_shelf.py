"""Optional public retail shelf photographs, verified in place. Never extract the archive."""
from __future__ import annotations

import argparse
import json
import stat
import time
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from .freshretail import REPO
from .inventory import _download_fixed, _prefix, check, daily_root, require, reserve, sha

MANIFEST = REPO / "configs/research/inventory-agrishelf-v1.json"
PIN = "cf1c8ae2d1c3c973dfe0255c340568f55830b7fe2459fcc4da1b90eb08e0008d"
SPEC = json.loads(MANIFEST.read_bytes())


def verified(*, fetch=False, resume=None):
    require(sha(MANIFEST) == PIN and SPEC["license"] == "CC-BY-4.0", "Unknown shelf source")
    spec = SPEC["file"]
    path = daily_root()/spec["local"]
    require(not path.is_symlink() and not path.is_junction(), "Unsafe archive location")
    if fetch and not path.exists():
        _download_fixed(path, spec, spec["url"], chunked=True, resume=resume)
    check(path, spec)
    return path


def validate_directory(entries):
    limits = SPEC["archive"]
    require(0 < len(entries) <= limits["maxEntries"], "Entry count")
    total, seen = 0, set()
    for item in entries:
        name = item.filename
        parts = name.rstrip("/").split("/")
        total += item.file_size
        require(name == item.orig_filename and name not in seen and "\\" not in name and ":" not in name and
                not {"", ".", ".."}.intersection(parts) and not stat.S_ISLNK(item.external_attr >> 16)
                and not item.flag_bits & 1 and item.compress_type in (ZIP_STORED, ZIP_DEFLATED)
                and 0 <= item.file_size <= limits["maxEntryBytes"] and total <= limits["maxTotalBytes"],
                "Unexpected archive member")
        if name.lower().endswith(".txt"):
            require(item.file_size <= limits["maxTextBytes"], "Oversized label")
        seen.add(name)
    return dict(entries=len(seen), inflatedBytes=total, extractedBytes=0)


def prepare(resume=None):
    start = time.perf_counter()
    spec = SPEC["file"]
    path = daily_root() / spec["local"]
    extra = 0 if path.exists() else spec["bytes"]
    if resume and extra:
        extra -= _prefix(path, spec, *resume).stat().st_size
    before = reserve(extra, raw=True)
    path = verified(fetch=True, resume=resume)
    with ZipFile(path) as z:
        directory = validate_directory(z.infolist())
    return dict(before=before, after=reserve(0), sha256=spec["sha256"], downloaded=extra, directory=directory,
                seconds=time.perf_counter()-start)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--resume", nargs=2, metavar=("BASENAME", "PREFIX_SHA256"))
    print(json.dumps(prepare(parser.parse_args().resume), indent=2))
