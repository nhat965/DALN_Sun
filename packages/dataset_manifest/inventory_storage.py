"""Local usage snapshot, independent of the allocation guard. Output contains no file names."""
from __future__ import annotations

import datetime as dt
import json
import os
import shutil
import stat
from pathlib import Path

from .inventory import BUDGET, daily_root, prior_floor, require, study_root

_PUBLIC = {"caviar", "citic-mtmc", "epfl-terrace1", "merl-shopping", "perceive",
           "ss-mot20-03", "ss-real5", "uci-396", "uci-409", "uci-online-retail-ii"}
_SENSITIVE = ("handoff", "private", "owner-data", "owner_data", "owner-pos", "owner-inventory")
_TEMP = (".part", ".tmp", "-wal", "-shm", "-journal", ".partial")
_MODELS = (".pt", ".pth", ".ckpt", ".onnx", "-model.json", "models.json", ".pkl", ".weights", ".lgb.txt")


def _allocation():
    if os.name != "nt":
        return lambda _, info: info.st_blocks * 512
    import ctypes as c
    from ctypes import wintypes as w

    class StandardInfo(c.Structure):
        _fields_ = [("allocation", c.c_longlong), ("end", c.c_longlong), ("links", w.DWORD),
                    ("deleting", c.c_ubyte), ("directory", c.c_ubyte)]

    k = c.WinDLL("kernel32", use_last_error=True)
    open_handle = k.CreateFileW
    open_handle.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p, w.DWORD, w.DWORD, w.HANDLE]
    open_handle.restype = w.HANDLE
    read_info = k.GetFileInformationByHandleEx
    read_info.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD]
    read_info.restype = w.BOOL
    close = k.CloseHandle
    close.argtypes = [w.HANDLE]
    close.restype = w.BOOL

    def allocated(path, info):
        # Metadata-only handle, share existing readers/writers, open the file itself.
        handle = open_handle("\\\\?\\" + os.path.abspath(path), 0, 7, None, 3, 0x00200000, None)
        if handle == w.HANDLE(-1).value:
            raise OSError("Cannot read file attributes")
        try:
            out = StandardInfo()
            if not read_info(handle, 1, c.byref(out), c.sizeof(out)) or out.directory or out.end != info.st_size:
                raise OSError("Incomplete or changing file information")
            return out.allocation
        finally:
            close(handle)
    return allocated


def _linked(info):
    return stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT


def scan(folder, seen, allocate, allow=None):
    """Charge each logical file. Count a known physical file only once across hard links."""
    row = dict(files=0, logical=0, allocated=0, staging=0, model=0, missing=False,
               blocked=0, skipped=0, allocUnknown=0, unknownLogical=0, sharedEntries=0,
               trainEvalParquet=0)
    if not folder.exists():
        row["missing"] = True
        return row
    require(folder.is_absolute() and folder.resolve() == folder and
            all(not _linked(p.lstat()) for p in [folder, *folder.parents]), "Linked storage root")

    def walk(path, restrict):
        with os.scandir(path) as entries:
            for item in entries:
                key = item.name.casefold()
                if (restrict is not None and key not in restrict) or any(s in key for s in _SENSITIVE):
                    row["skipped"] += 1
                    continue
                try:
                    info = item.stat(follow_symlinks=False)
                    if _linked(info):
                        row["skipped"] += 1
                        continue
                    if stat.S_ISDIR(info.st_mode):
                        walk(item.path, None)
                        continue
                    if not stat.S_ISREG(info.st_mode):
                        row["skipped"] += 1
                        continue
                    row["files"] += 1
                    row["logical"] += info.st_size
                    # The FreshRetail roots mix the two input splits with derived
                    # SQLite stores, model bundles and evaluation summaries.
                    if key in ("train.parquet", "eval.parquet"):
                        row["trainEvalParquet"] += info.st_size
                    if key.endswith(_TEMP):
                        row["staging"] += info.st_size
                    if key.endswith(_MODELS):
                        row["model"] += info.st_size
                    # DirEntry.stat on Windows may omit nlink/ino. os.stat fills them.
                    try:
                        if os.name == "nt":
                            current = os.stat(item.path, follow_symlinks=False)
                            if _linked(current) or current.st_size != info.st_size:
                                raise OSError("Changed file")
                            info = current
                        if info.st_nlink > 1 and info.st_ino:
                            identity = (info.st_dev, info.st_ino)
                            if identity in seen:
                                row["sharedEntries"] += 1
                                continue
                            seen.add(identity)
                        row["allocated"] += allocate(item.path, info)
                    except (OSError, AttributeError):
                        row["allocUnknown"] += 1
                        row["unknownLogical"] += info.st_size
                except OSError:
                    row["blocked"] += 1
    walk(folder, allow)
    return row


def by_role(roots):
    """Partition the charged logical bytes. Suffix-based counters remain overlays."""
    roles = dict(publicDatasetAreas=0, generatedAndProcessed=0, modelsDirectory=0,
                 legacyStaging=0, legacyArtifactStore=0)
    for name, row in roots.items():
        size = row["logical"]
        if name in ("50K", "LT"):
            raw = row["trainEvalParquet"]
            roles["publicDatasetAreas"] += raw
            roles["generatedAndProcessed"] += size - raw
        elif name in ("physicalAI", "otherPublicRaw", "daily", "site03", "supplement"):
            roles["publicDatasetAreas"] += size
        elif name in ("generated", "processed", "priorRuns", "priorV3", "current"):
            roles["generatedAndProcessed"] += size
        elif name == "models":
            roles["modelsDirectory"] += size
        elif name == "staging":
            roles["legacyStaging"] += size
        elif name == "artifactStore":
            roles["legacyArtifactStore"] += size
        else:
            raise ValueError("Storage root needs an accounting role")
    require(sum(roles.values()) == sum(row["logical"] for row in roots.values()) and min(roles.values()) >= 0,
            "Inconsistent usage totals")
    return roles


def usage():
    data = daily_root()
    study = study_root()
    runs = study.parent if study.parent.name == "inventory-digital-twin-v1" else study
    require(not data.is_relative_to(runs) and not runs.is_relative_to(data), "Separate input and output roots")
    folders = {}
    # Prior research areas are opt-in. Only visit named public categories, never
    # owner handoffs, the whole repository, the archive or the drive at large.
    legacy = os.getenv("SMARTSTORE_STORAGE_WORKSPACE")
    if legacy:
        old = Path(legacy)
        require(old.is_absolute() and (old/"configs/storage").is_dir(), "Unknown workspace")
        datasets = data.parent
        require(datasets.name == "SmartStore_Datasets" and runs.name == "inventory-digital-twin-v1" and
                runs.parent.name == "SmartStore_Runs", "Use the standard project layout for shared measurements")
        folders.update(physicalAI=old/"datasets/raw/physicalai-smartspaces", generated=old/"reports/generated",
                       otherPublicRaw=old/"datasets/raw", processed=old/"datasets/processed", models=old/"models",
                       **{"50K": datasets/"FreshRetailNet-50K", "LT": datasets/"FreshRetailNet-LT"},
                       site03=datasets/"Perceive-Site03", priorRuns=runs.parent/"retail-alert-policy-v2",
                       priorV3=runs.parent/"retail-morning-policy-v3", supplement=datasets/"SmartStore-Inventory")
        for key, variable, leaf in (("staging", "SMARTSTORE_STORAGE_STAGING", "staging"),
                                    ("artifactStore", "SMARTSTORE_STORAGE_ARTIFACTS", "v1")):
            selected = os.getenv(variable)
            if not selected:
                continue
            folder = Path(selected)
            require(folder.is_absolute() and folder.name == leaf and
                    (key != "artifactStore" or folder.parent.name == "smartstore_artifact_store") and
                    all(not folder.is_relative_to(p) and not p.is_relative_to(folder)
                        for p in [data, runs, *folders.values()]), "Invalid shared storage root")
            folders[key] = folder
    folders.update(daily=data, current=runs)
    seen = set()
    allocate = _allocation()
    roots = {k: scan(p, seen, allocate, _PUBLIC if k == "otherPublicRaw" else None)
             for k, p in folders.items()}
    logical = sum(r["logical"] for r in roots.values())
    charged = roots["daily"]["logical"] + roots["current"]["logical"]
    require(all(not roots[k]["skipped"] and not roots[k]["blocked"] for k in ("daily", "current")),
            "Incomplete inventory measurement")
    prior = max(prior_floor(), logical - charged)
    return dict(timestamp=dt.datetime.now(dt.timezone.utc).isoformat(), roots=roots,
                allocationMethod="FILE_STANDARD_INFO.AllocationSize" if os.name == "nt" else "st_blocks * 512",
                logical=logical, logicalByRole=by_role(roots), allocated=sum(r["allocated"] for r in roots.values()),
                allocationUnavailableFiles=sum(r["allocUnknown"] for r in roots.values()),
                allocationUnavailableLogical=sum(r["unknownLogical"] for r in roots.values()),
                modelFileBytes=sum(r["model"] for r in roots.values()),
                temporaryFileBytes=sum(r["staging"] for r in roots.values()),
                prior=prior, charged=charged, accounted=prior+charged, projectCap=BUDGET["projectCap"],
                remaining=min(BUDGET["additionalAllocation"]-charged, BUDGET["projectCap"]-prior-charged),
                freeInput=shutil.disk_usage(data).free, freeOutput=shutil.disk_usage(study).free,
                freeReserve=BUDGET["freeReserve"],
                scope="Named research areas only. Logical bytes govern. Allocation excludes directories, "
                      "unknown files and repeated hard links. Model and temporary file suffixes are subsets. "
                      "If measured prior use exceeds the guard floor, set SMARTSTORE_INVENTORY_PRIOR_BYTES "
                      "to the higher value before any further writes.")


if __name__ == "__main__":
    print(json.dumps(usage(), indent=2))
