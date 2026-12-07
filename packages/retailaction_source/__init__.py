"""Read-only access to indexed, member-verified RetailAction clips."""

import hashlib
import json
import math
import os
import re
import sqlite3
import stat
import subprocess
import tarfile
import tempfile
from contextlib import closing
from pathlib import Path

DATASET = "standard-cognition/RetailAction"
REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
SPLITS = ("train", "validation", "test")
RANKS = ("rank0", "rank1")
FILENAMES = ("metadata.json", "rank0_video.mp4", "rank1_video.mp4")
LIMIT = 32 * 1024 * 1024
BLOCK = 512
SHA = re.compile(r"[0-9a-f]{64}")
SAMPLE = re.compile(r"[0-9]{6}")


class SourceError(ValueError):
    """A dataset, archive, member, metadata, or extraction gate failed."""


def _require(condition, message):
    if not condition:
        raise SourceError(message)


def _json(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            _require(key not in result, f"Duplicate JSON key: {key}")
            result[key] = value
        return result

    def invalid(token):
        raise SourceError(f"Nonfinite JSON constant: {token}")

    def finite(token):
        value = float(token)
        _require(math.isfinite(value), f"Nonfinite JSON number: {token}")
        return value

    try:
        return json.loads(raw, object_pairs_hook=pairs, parse_constant=invalid, parse_float=finite)
    except (UnicodeError, json.JSONDecodeError, RecursionError) as error:
        raise SourceError(f"Invalid JSON: {error}") from error


def _digest(path):
    with Path(path).open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def _git(root, *args):
    try:
        return subprocess.run(
            ["git", "-c", f"safe.directory={root.as_posix()}", "-C", str(root), *args],
            capture_output=True, text=True, check=True, timeout=15,
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError) as error:
        raise SourceError(f"Git dataset verification failed: {error}") from error


def _load_manifest(root, manifest_path):
    raw = Path(manifest_path).read_bytes()
    manifest = _json(raw)
    _require(isinstance(manifest, dict), "Manifest must be an object")
    revision = manifest.get("revision", "")
    asset = manifest.get("asset_class")
    _require(manifest.get("schema_version") == "ra01-archive-audit-1.0"
             and manifest.get("verified") is True and manifest.get("dataset") == DATASET
             and asset in ("real", "synthetic")
             and isinstance(revision, str) and re.fullmatch(r"[0-9a-f]{40}", revision),
             "Invalid verified-archive manifest")
    _require(isinstance(manifest.get("source_root"), str)
             and Path(manifest["source_root"]).resolve() == root, "Manifest source root mismatch")
    if asset == "real":
        _require(revision == REVISION and _git(root, "rev-parse", "HEAD") == revision,
                 "Dataset revision mismatch")
    archives = {}
    _require(isinstance(manifest.get("archives"), list), "Missing archive records")
    for record in manifest["archives"]:
        _require(isinstance(record, dict), "Invalid archive record")
        split = record.get("split")
        _require(split in SPLITS and split not in archives, "Invalid or duplicate archive split")
        path = root / "data" / f"{split}.tar"
        _require(isinstance(record.get("path"), str) and Path(record["path"]).resolve() == path
                 and path.resolve() == path and not path.is_symlink(), f"Unexpected archive path: {path}")
        size = record.get("bytes")
        digest = record.get("sha256")
        _require(type(size) is int and size > 0 and isinstance(digest, str) and SHA.fullmatch(digest)
                 and record.get("expected_sha256") == digest and record.get("sha256_match") is True
                 and record.get("expected_bytes") == size and record.get("size_match") is True
                 and record.get("full_archive_bytes_read") == size and record.get("tar_readability") == "PASS"
                 and record.get("unsafe_entry_count") == 0, f"Unverified archive: {split}")
        if asset == "real":
            pointer = f"version https://git-lfs.github.com/spec/v1\noid sha256:{digest}\nsize {size}"
            _require(_git(root, "show", f"{revision}:data/{split}.tar") == pointer,
                     f"Pinned LFS pointer mismatch: {split}")
        archives[split] = (path, size, digest)
    _require(set(archives) == set(SPLITS), "Manifest must cover all three splits")
    return asset, revision, archives, hashlib.sha256(raw).hexdigest()


def _identity(info):
    _require(stat.S_ISREG(info.st_mode), "Archive must be a regular file")
    # Windows stat and fstat can report different ctime conventions for the same handle.
    return (info.st_size, info.st_mtime_ns, info.st_dev, info.st_ino,
            info.st_ctime_ns if os.name != "nt" else None)


def _signature(info):
    return json.dumps(_identity(info), separators=(",", ":"))


def _outside_dataset(path, root):
    resolved = Path(path).resolve()
    _require(not resolved.is_relative_to(root), f"Output is inside the dataset: {resolved}")
    return resolved


def _member_parts(name):
    parts = name.split("/")
    _require(not any(part in ("", ".", "..") or not re.fullmatch(r"[A-Za-z0-9_.-]+", part)
                     or part.endswith(".") for part in parts), f"Unsafe TAR path: {name!r}")
    return parts


def _pax_attributes(raw):
    while raw:
        length, sep, entry = raw.partition(b" ")
        _require(sep and len(length) <= 8 and length.isdigit(), "Invalid PAX record")
        size = int(length)
        key, equals, _ = entry[:size - len(length) - 2].partition(b"=")
        _require(len(length) + 3 <= size <= len(raw) and raw[size - 1:size] == b"\n" and equals,
                 "Invalid PAX record length")
        _require(key in (b"mtime", b"ctime", b"atime", b"SCHILY.fflags")
                 or key.startswith((b"LIBARCHIVE.xattr.", b"SCHILY.xattr.")),
                 f"Unsupported PAX attribute: {key!r}")
        raw = raw[size:]


def _scan_archive(source, split, size):
    """Read raw TAR headers by seek. PAX may carry timestamps or ignored xattrs only."""
    position = 0
    pax = False
    while position + BLOCK <= size:
        source.seek(position)
        header = source.read(BLOCK)
        if header == bytes(BLOCK):
            _require(not pax and source.read(BLOCK) == bytes(BLOCK), "Invalid TAR end marker")
            while padding := source.read(1024 * 1024):
                _require(not any(padding), "Nonzero bytes after TAR end marker")
            return
        try:
            member = tarfile.TarInfo.frombuf(header, "ascii", "strict")
        except (tarfile.HeaderError, UnicodeError, ValueError) as error:
            raise SourceError(f"Invalid TAR header at {position}: {error}") from error
        offset = position + BLOCK
        _require(0 <= member.size <= LIMIT, f"Member exceeds size limit: {member.name!r}")
        position = offset + ((member.size + BLOCK - 1) // BLOCK) * BLOCK
        _require(position <= size, f"TAR member extends beyond file: {member.name!r}")
        _require(not member.linkname, f"Unexpected TAR link target: {member.name!r}")
        if member.type == tarfile.XHDTYPE:
            _require(not pax and member.size <= 64 * 1024, "Unexpected or oversized PAX header")
            # Python's standard PAX marker is structural and cannot become an extracted path.
            if member.name != "././@PaxHeader":
                _member_parts(member.name)
            _pax_attributes(source.read(member.size))
            pax = True
            continue
        pax = False
        parts = _member_parts(member.name)
        if member.type == tarfile.DIRTYPE:
            _require(member.size == 0 and parts[0] == split
                     and (len(parts) == 1 or (len(parts) == 2 and SAMPLE.fullmatch(parts[1]))),
                     f"Unexpected TAR directory: {member.name!r}")
            continue
        _require(member.type in (tarfile.REGTYPE, tarfile.AREGTYPE),
                 f"Unsafe TAR entry type: {member.name!r}")
        sample_sidecar = (len(parts) == 3 and parts[0] == split and SAMPLE.fullmatch(parts[1])
                          and parts[2].startswith("._") and parts[2][2:] in FILENAMES)
        if parts == [f"._{split}"] or parts in ([split, "._.DS_Store"], [split, ".DS_Store"]) or sample_sidecar:
            yield member.name, "", member.name, offset, member.size
            continue
        _require(len(parts) == 3 and parts[0] == split and SAMPLE.fullmatch(parts[1])
                 and parts[2] in FILENAMES and member.size > 0, f"Unexpected TAR member: {member.name!r}")
        yield member.name, parts[1], parts[2], offset, member.size
    raise SourceError("TAR ended without two zero blocks")


def _expected_members(row, asset):
    split = row.get("split")
    sample_id = row.get("sample_id")
    _require(split in SPLITS and isinstance(sample_id, str) and SAMPLE.fullmatch(sample_id)
             and row.get("asset_class") == asset, "Invalid sample evidence key")
    _require(isinstance(row.get("views"), dict) and set(row["views"]) <= set(RANKS),
             "Invalid view evidence")
    if asset == "real":
        _require(set(row["views"]) == set(RANKS), f"Incomplete real evidence: {split}/{sample_id}")
    yield split, sample_id, "metadata.json", row.get("metadata_path"), row.get("metadata_sha256"), None, None
    for rank, view in row["views"].items():
        _require(isinstance(view, dict) and type(view.get("frames")) is int and view["frames"] > 0
                 and type(view.get("bytes")) is int and view["bytes"] > 0, "Invalid video evidence")
        yield split, sample_id, f"{rank}_video.mp4", view.get("path"), view.get("sha256"), view["bytes"], view["frames"]


def build_index(root, index_path, verified_manifest, evidence_index):
    """Build a new SQLite index, using RA-01 hashes without reading video payloads."""
    root = Path(root).resolve(strict=True)
    destination = _outside_dataset(index_path, root)
    _require(not destination.exists(), f"Index already exists: {destination}")
    asset, revision, archives, manifest_sha = _load_manifest(root, verified_manifest)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".retailaction-index-", dir=destination.parent) as staging:
        temporary = Path(staging) / "index.sqlite3"
        with closing(sqlite3.connect(temporary)) as connection, connection:
            connection.executescript("""
                PRAGMA user_version = 1;
                CREATE TABLE provenance (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE archives (split TEXT PRIMARY KEY, path TEXT NOT NULL, bytes INTEGER NOT NULL,
                    sha256 TEXT NOT NULL, revision TEXT NOT NULL, signature TEXT NOT NULL);
                CREATE TABLE members (split TEXT, sample_id TEXT, name TEXT, path TEXT, offset INTEGER,
                    bytes INTEGER, sha256 TEXT, frames INTEGER, PRIMARY KEY (split, path));
                CREATE UNIQUE INDEX members_by_sample ON members (split, sample_id, name);
            """)
            for split, (path, size, digest) in archives.items():
                with path.open("rb") as source:
                    initial = _signature(os.fstat(source.fileno()))
                    _require(os.fstat(source.fileno()).st_size == size, f"Archive size changed: {split}")
                    connection.execute("INSERT INTO archives VALUES (?, ?, ?, ?, ?, ?)",
                                       (split, str(path), size, digest, revision, initial))
                    try:
                        connection.executemany("INSERT INTO members VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)",
                                               ((split, sample_id, name, member_path, offset, nbytes)
                                                for member_path, sample_id, name, offset, nbytes
                                                in _scan_archive(source, split, size)))
                    except sqlite3.IntegrityError as error:
                        raise SourceError(f"Duplicate TAR member: {split}") from error
                    _require(initial == _signature(os.fstat(source.fileno())) == _signature(path.stat()),
                             f"Archive changed while indexing: {split}")
            evidence_sha = hashlib.sha256()
            with Path(evidence_index).open("rb") as evidence:
                for line in iter(lambda: evidence.readline(LIMIT + 1), b""):
                    _require(len(line) <= LIMIT, "Sample evidence record exceeds size limit")
                    evidence_sha.update(line)
                    row = _json(line)
                    _require(isinstance(row, dict), "Sample evidence must be an object")
                    for split, sample_id, filename, path, digest, size, frames in _expected_members(row, asset):
                        _require(path == f"{split}/{sample_id}/{filename}" and isinstance(digest, str)
                                 and SHA.fullmatch(digest), f"Invalid member provenance: {path!r}")
                        updated = connection.execute(
                            "UPDATE members SET sha256=?, frames=? WHERE split=? AND path=? "
                            "AND sha256 IS NULL AND (? IS NULL OR bytes=?)",
                            (digest, frames, split, path, size, size),
                        ).rowcount
                        _require(updated == 1, f"TAR and evidence disagree: {path}")
            uncovered = connection.execute(
                "SELECT path FROM members WHERE sample_id != '' AND sha256 IS NULL LIMIT 1"
            ).fetchone()
            _require(uncovered is None, f"TAR member lacks evidence: {uncovered}")
            provenance = {"asset_class": asset, "revision": revision, "manifest_sha256": manifest_sha,
                              "evidence_sha256": evidence_sha.hexdigest()}
            connection.executemany("INSERT INTO provenance VALUES (?, ?)", provenance.items())
            summary = {}
            for split in SPLITS:
                members, samples = connection.execute(
                    "SELECT COUNT(*), SUM(name = 'metadata.json') FROM members WHERE split=?",
                    (split,),
                ).fetchone()
                _require(samples and samples > 0, f"Split has no samples: {split}")
                summary[split] = {"members": members, "samples": samples}
        # A same-volume hard link publishes the completed file without replacing a concurrent build.
        try:
            os.link(temporary, destination)
        except FileExistsError as error:
            raise SourceError(f"Index already exists: {destination}") from error
    return dict(provenance, splits=summary)


def _key(split, sample_id):
    _require(split in SPLITS and isinstance(sample_id, str) and SAMPLE.fullmatch(sample_id),
             "Invalid split or six-digit sample ID")


def _availability(record, key):
    if key not in record:
        return "missing"
    if record[key] is None:
        return "null"
    _require(isinstance(record[key], list), f"Expected an array for {key}")
    return "present"


def _unit(value):
    return type(value) in (int, float) and 0 <= value <= 1


def _content(raw):
    document = _json(raw)
    _require(isinstance(document, dict) and isinstance(document.get("content"), dict),
             "Missing metadata content object")
    content = document["content"]
    for name in ("action_cam", "labels", "segment_info"):
        _require(isinstance(content.get(name), dict), f"Missing metadata object: {name}")
    labels = content["labels"].get("action")
    _require(isinstance(labels, list), "Missing labels.action array")
    for event in labels:
        _require(isinstance(event, dict) and event.get("label") in ("take", "put", "touch")
                 and _unit(event.get("start")) and _unit(event.get("end")) and event["start"] <= event["end"],
                 "Invalid normalized action interval or label")
        spatial = event.get("spatial")
        _require(isinstance(spatial, dict) and isinstance(spatial.get("action_cam"), dict),
                 "Missing action spatial points")
        for point in spatial["action_cam"].values():
            _require(isinstance(point, dict) and _unit(point.get("x")) and _unit(point.get("y")),
                     "Invalid normalized action point")
    return content


class RetailActionSource:
    """Open a locally built index and verify every requested payload against RA-01."""

    def __init__(self, root, index_path, verified_manifest, evidence_index=None):
        self.root = Path(root).resolve(strict=True)
        self.index_path = Path(index_path).resolve(strict=True)
        self.asset_class, self.revision, self.archives, manifest_sha = _load_manifest(
            self.root, verified_manifest,
        )
        with closing(self._connect()) as connection:
            _require(connection.execute("PRAGMA user_version").fetchone()[0] == 1,
                     "Unsupported index version")
            provenance = dict(connection.execute("SELECT key, value FROM provenance"))
            _require(provenance.get("revision") == self.revision
                     and provenance.get("asset_class") == self.asset_class
                     and provenance.get("manifest_sha256") == manifest_sha, "Index provenance mismatch")
            if evidence_index is not None:
                _require(provenance.get("evidence_sha256") == _digest(evidence_index),
                         "Index sample-evidence fingerprint mismatch")
            self.signatures = {}
            for split, (path, size, digest) in self.archives.items():
                saved = connection.execute("SELECT path, bytes, sha256, revision, signature "
                                           "FROM archives WHERE split=?", (split,)).fetchone()
                _require(saved is not None and tuple(saved) ==
                         (str(path), size, digest, self.revision, _signature(path.stat())),
                         f"Archive identity changed since indexing: {split}")
                self.signatures[split] = saved["signature"]

    def _connect(self):
        connection = sqlite3.connect(self.index_path.as_uri() + "?mode=ro", uri=True)
        connection.row_factory = sqlite3.Row
        return connection

    def _members(self, split, sample_id):
        _key(split, sample_id)
        with closing(self._connect()) as connection:
            rows = connection.execute("SELECT * FROM members WHERE split=? AND sample_id=?", (split, sample_id))
            members = {row["name"]: dict(row) for row in rows}
        _require("metadata.json" in members, f"Unknown sample: {split}/{sample_id}")
        return members

    def _read(self, member):
        split = member["split"]
        path, archive_size, _ = self.archives[split]
        offset, size, digest = member["offset"], member["bytes"], member["sha256"]
        _require(type(offset) is int and offset >= BLOCK and offset % BLOCK == 0
                 and type(size) is int and 0 < size <= LIMIT and offset + size <= archive_size
                 and isinstance(digest, str) and SHA.fullmatch(digest), f"Invalid index row: {member['path']}")
        _require(path.resolve() == path and not path.is_symlink(), f"Archive path changed: {split}")
        with path.open("rb") as source:
            expected = self.signatures[split]
            _require(_signature(os.fstat(source.fileno())) == expected, f"Archive stat changed: {split}")
            source.seek(offset)
            payload = source.read(size)
            _require(_signature(os.fstat(source.fileno())) == _signature(path.stat()) == expected,
                     f"Archive changed while reading: {split}")
        _require(len(payload) == size and hashlib.sha256(payload).hexdigest() == digest,
                 f"Member SHA-256 mismatch: {member['path']}")
        return payload

    def inspect_sample(self, split, sample_id):
        members = self._members(split, sample_id)
        metadata = members["metadata.json"]
        content = _content(self._read(metadata))
        views = {}
        for rank in RANKS:
            record = content["action_cam"].get(rank, {})
            _require(isinstance(record, dict), f"Invalid action_cam object: {rank}")
            video = members.get(f"{rank}_video.mp4")
            frames = video["frames"] if video else None
            view = {"video_available": video is not None, "frames": frames,
                        "video_sha256": video["sha256"] if video else None,
                        "metadata_available": rank in content["action_cam"]}
            for field in ("frame_timestamps", "poses", "sampling_scores"):
                status = _availability(record, field)
                if status != "missing":
                    view[field] = record[field]
                view[f"{field}_status"] = status
            timestamps = view.get("frame_timestamps")
            if timestamps is not None:
                _require(all(isinstance(stamp, str) for stamp in timestamps), "Invalid frame timestamp array")
                view["frame_timestamps_status"] = (
                    "frame_count_unavailable" if frames is None else
                    "count_match" if len(timestamps) == frames else "count_mismatch"
                )
            views[rank] = view
        return {"asset_class": self.asset_class, "dataset": DATASET, "revision": self.revision, "split": split,
                    "sample_id": sample_id, "archive_sha256": self.archives[split][2],
                    "metadata_sha256": metadata["sha256"], "metadata_path": metadata["path"],
                    "labels": content["labels"]["action"],
                    "segment_info": content["segment_info"], "views": views}

    def read_metadata(self, split, sample_id):
        """Return verified metadata bytes with the publisher's original representation."""
        return self._read(self._members(split, sample_id)["metadata.json"])

    def _triplet(self, split, sample_id):
        members = self._members(split, sample_id)
        for name in FILENAMES:
            _require(name in members, f"Missing member: {split}/{sample_id}/{name}")
        return members

    def read_pair(self, split, sample_id):
        """Return verified encoded video bytes for each rank (32 MiB cap per rank)."""
        members = self._triplet(split, sample_id)
        return {rank: self._read(members[f"{rank}_video.mp4"]) for rank in RANKS}

    def extract_sample(self, split, sample_id, output_root):
        """Copy the verified triplet to a new output_root/split/sample_id directory."""
        members = self._triplet(split, sample_id)
        output = _outside_dataset(output_root, self.root)
        split_path = output / split
        target = split_path / sample_id
        split_path.mkdir(parents=True, exist_ok=True)
        _require(split_path.resolve() == split_path and target.resolve() == target,
                 "Extraction target traverses an existing link")
        try:
            target.mkdir()
        except FileExistsError as error:
            raise SourceError(f"Extraction target already exists: {target}") from error
        written = []
        try:
            for name in FILENAMES:
                payload = self._read(members[name])
                path = target / name
                with path.open("xb") as stream:
                    written.append(path)
                    stream.write(payload)
        except BaseException:
            for path in written:
                path.unlink()
            target.rmdir()
            raise
        return target
