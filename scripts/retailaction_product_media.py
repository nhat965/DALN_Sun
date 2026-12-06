"""Extract one authorized, checksum-bound validation video pair into a bounded local cache."""

import argparse
import hashlib
import json
import os
import re
import stat
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from packages.retailaction_source import RetailActionSource

NAMES = ("rank0_video.mp4", "rank1_video.mp4")
MAX_PAIRS = 64
MAX_BYTES = 128 << 20
MAX_MEMBER = 32 << 20


def require(condition, message):
    if not condition:
        raise ValueError(message)


def identity(path, *, directory):
    info = path.lstat()
    linked = stat.S_ISLNK(info.st_mode) or getattr(info, "st_reparse_tag", 0) & 0x20000000
    valid_type = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode) and info.st_nlink == 1
    require(not linked and valid_type, "Untrusted media-cache path")
    return info


def pair_bytes(path):
    identity(path, directory=True)
    require({entry.name for entry in path.iterdir()} == set(NAMES), "Unexpected cached media contents")
    sizes = [identity(path / name, directory=False).st_size for name in NAMES]
    require(all(0 < size <= MAX_MEMBER for size in sizes), "Invalid cached media length")
    return sum(sizes)


def verify_pair(path, expected):
    pair_bytes(path)
    for name, sha in zip(NAMES, expected, strict=True):
        with (path / name).open("rb") as file:
            require(hashlib.file_digest(file, "sha256").hexdigest() == sha, "Cached media digest mismatch")


def publish_pair(source, cache, sample, expected):
    require(re.fullmatch(r"[0-9]{6}", sample), "Invalid validation sample")
    require(all(re.fullmatch(r"[a-f0-9]{64}", sha) for sha in expected), "Invalid expected media digest")
    require(cache.resolve() == cache.absolute() and "reports" in cache.parts
            and "generated" in cache.parts, "Cache must be a generated directory")
    cache.mkdir(parents=True, exist_ok=True)
    identity(cache, directory=True)
    lock = cache / ".publish"
    lock.mkdir()
    try:
        target = cache / sample
        if target.exists() or target.is_symlink():
            verify_pair(target, expected)
            return
        cached = []
        for path in cache.iterdir():
            if path == lock:
                continue
            require(re.fullmatch(r"[0-9]{6}", path.name), "Unexpected cache entry")
            cached.append((identity(path, directory=True).st_mtime_ns, path, pair_bytes(path)))
        # The source independently verifies the requested two TAR members on every cache miss.
        contents = source.read_pair("validation", sample)
        size = sum(len(contents[rank]) for rank in ("rank0", "rank1"))
        require(0 < size <= MAX_BYTES, "Media exceeds the cache budget")
        for rank, sha in zip(("rank0", "rank1"), expected, strict=True):
            require(0 < len(contents[rank]) <= MAX_MEMBER
                    and hashlib.sha256(contents[rank]).hexdigest() == sha, "Product and source media hashes differ")
        total = sum(record[2] for record in cached)
        oldest = iter(sorted(cached))
        count = len(cached)
        while count >= MAX_PAIRS or total + size > MAX_BYTES:
            _, path, previous_size = next(oldest)
            pair_bytes(path)
            for name in NAMES:
                (path / name).unlink()
            path.rmdir()
            count -= 1
            total -= previous_size
        stage = Path(tempfile.mkdtemp(prefix=".pair-", dir=cache))
        try:
            for rank, name in zip(("rank0", "rank1"), NAMES, strict=True):
                with (stage / name).open("xb") as file:
                    file.write(contents[rank])
                    file.flush()
                    os.fsync(file.fileno())
            verify_pair(stage, expected)
            require(not target.exists() and not target.is_symlink(), "Pair already exists")
            stage.rename(target)
        finally:
            if stage.exists():
                for name in NAMES:
                    (stage / name).unlink(missing_ok=True)
                stage.rmdir()
    finally:
        lock.rmdir()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("data-root", "index", "archive-manifest", "evidence-index", "cache-root"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    parser.add_argument("--sample", required=True)
    parser.add_argument("--sha-rank0", required=True)
    parser.add_argument("--sha-rank1", required=True)
    args = parser.parse_args()
    source = RetailActionSource(args.data_root, args.index, args.archive_manifest, args.evidence_index)
    require(source.asset_class == "real", "Media must belong to the verified real dataset")
    publish_pair(source, args.cache_root, args.sample, (args.sha_rank0, args.sha_rank1))
    print(json.dumps({"status": "AVAILABLE"}))


if __name__ == "__main__":
    main()
