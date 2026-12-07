import hashlib
import io
import json
import os
import runpy
import subprocess
import sys
import tarfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from packages.retailaction_source import (
    DATASET,
    SPLITS,
    RetailActionSource,
    SourceError,
    build_index,
)

REVISION = "1" * 40


def sha(blob):
    return hashlib.sha256(blob).hexdigest()


def event(label):
    return {"label": label, "start": 0.125, "end": 0.75,
                "spatial": {"action_cam": {"rank0": {"x": 0.23, "y": 0.89}}}}


def metadata(labels):
    return json.dumps({"content": {
        "labels": {"action": labels},
        "segment_info": {},
        "action_cam": {
            "rank0": {"frame_timestamps": ["1970-01-01T00:00:00"], "poses": [None, {"pose": None}]},
            "rank1": {"frame_timestamps": None, "sampling_scores": None},
        },
    }}).encode()


def fixture(tmp_path, *, missing_view=False, invalid_metadata=None, unsafe=None, bad_hash=False):
    root = tmp_path / "dataset"
    (root / "data").mkdir(parents=True)
    manifest = {"schema_version": "ra01-archive-audit-1.0", "dataset": DATASET, "revision": REVISION,
                    "source_root": str(root), "verified": True, "asset_class": "synthetic", "archives": []}
    evidence = []
    for split in SPLITS:
        archive = root / "data" / f"{split}.tar"
        with tarfile.open(archive, "w") as output:
            for sample_id, labels in (("000000", []), ("000001", [event("take"), event("put")])):
                sample = f"{split}/{sample_id}"
                raw = metadata(labels) if invalid_metadata is None else invalid_metadata
                paths = {f"{sample}/metadata.json": raw}
                row = {"split": split, "sample_id": sample_id, "asset_class": "synthetic",
                           "metadata_path": f"{sample}/metadata.json", "metadata_sha256": sha(raw), "views": {}}
                for rank in ("rank0", "rank1"):
                    if rank == "rank1" and missing_view and sample_id == "000000":
                        continue
                    path = f"{sample}/{rank}_video.mp4"
                    video = b"synthetic-not-encoded:" + rank.encode()
                    paths[path] = video
                    row["views"][rank] = {"path": path, "sha256": "0" * 64 if bad_hash else sha(video),
                                              "bytes": len(video), "frames": 63 if rank == "rank0" else 9}
                for path, blob in paths.items():
                    info = tarfile.TarInfo(path)
                    info.size = len(blob)
                    output.addfile(info, io.BytesIO(blob))
                evidence.append(row)
            if unsafe is not None:
                output.addfile(unsafe)
        blob = archive.read_bytes()
        digest = sha(blob)
        size = len(blob)
        manifest["archives"].append({"split": split, "path": str(archive), "bytes": size,
                                         "expected_bytes": size, "sha256": digest, "expected_sha256": digest,
                                         "full_archive_bytes_read": size, "sha256_match": True, "size_match": True,
                                         "tar_readability": "PASS", "unsafe_entry_count": 0})
    manifest_file = tmp_path / "manifest.json"
    evidence_file = tmp_path / "evidence.jsonl"
    manifest_file.write_text(json.dumps(manifest), encoding="utf-8")
    evidence_file.write_text("\n".join(json.dumps(row) for row in evidence), encoding="utf-8")
    return root, tmp_path / "index.sqlite3", manifest_file, evidence_file


def test_verified_triplet(tmp_path):
    args = fixture(tmp_path)
    result = build_index(*args)
    assert result["splits"]["validation"] == {"members": 6, "samples": 2}
    source = RetailActionSource(*args)
    pair = source.read_pair("validation", "000000")
    assert pair == {rank: b"synthetic-not-encoded:" + rank.encode() for rank in ("rank0", "rank1")}
    sample = source.inspect_sample("validation", "000000")
    assert sample["metadata_sha256"] == sha(source.read_metadata("validation", "000000"))
    assert sample["asset_class"] == "synthetic"
    target = source.extract_sample("validation", "000000", tmp_path / "clips")
    assert (target / "rank1_video.mp4").read_bytes() == pair["rank1"]
    with pytest.raises(SourceError, match="already exists"):
        source.extract_sample("validation", "000000", tmp_path / "clips")
    with pytest.raises(SourceError, match="inside the dataset"):
        source.extract_sample("validation", "000000", args[0] / "clips")
    with pytest.raises(SourceError, match="already exists"):
        build_index(*args)


def test_availability_and_raw_normalized_annotations(tmp_path):
    args = fixture(tmp_path)
    build_index(*args)
    source = RetailActionSource(*args)
    assert source.inspect_sample("validation", "000000")["labels"] == []
    sample = source.inspect_sample("validation", "000001")
    assert sample["labels"] == [event("take"), event("put")]
    first, second = sample["views"]["rank0"], sample["views"]["rank1"]
    assert first["frames"] == 63
    assert first["frame_timestamps_status"] == "count_mismatch"
    assert first["poses"] == [None, {"pose": None}]
    assert second["frames"] == 9
    assert second["frame_timestamps_status"] == "null"
    assert second["frame_timestamps"] is None
    assert second["poses_status"] == "missing"
    assert "poses" not in second


def test_missing_view(tmp_path):
    args = fixture(tmp_path, missing_view=True)
    build_index(*args)
    source = RetailActionSource(*args)
    assert not source.inspect_sample("train", "000000")["views"]["rank1"]["video_available"]
    with pytest.raises(SourceError, match="Missing member"):
        source.read_pair("train", "000000")


def test_malformed_metadata(tmp_path):
    args = fixture(tmp_path, invalid_metadata=b"{ invalid }")
    build_index(*args)
    with pytest.raises(SourceError, match="Invalid JSON"):
        RetailActionSource(*args).inspect_sample("train", "000000")


@pytest.mark.parametrize("name,typeflag", [
    ("../evil", tarfile.REGTYPE), ("train\\evil", tarfile.REGTYPE), ("D:/evil", tarfile.REGTYPE),
    ("/evil", tarfile.REGTYPE), ("train//evil", tarfile.REGTYPE), ("train/evil:ads", tarfile.REGTYPE),
    ("train/000001/link", tarfile.SYMTYPE), ("train/000001/link", tarfile.LNKTYPE),
    ("train/000001/dev", tarfile.CHRTYPE), ("train/000001/fifo", tarfile.FIFOTYPE),
])
def test_unsafe_entries(tmp_path, name, typeflag):
    bad = tarfile.TarInfo(name)
    bad.type = typeflag
    args = fixture(tmp_path, unsafe=bad)
    with pytest.raises(SourceError, match="Unsafe TAR"):
        build_index(*args)
    assert not args[1].exists()


def test_pax_path_override_denied(tmp_path):
    bad = tarfile.TarInfo("train/000000/metadata.json")
    bad.pax_headers = {"path": "../escape"}
    args = fixture(tmp_path, unsafe=bad)
    with pytest.raises(SourceError, match="Unsupported PAX"):
        build_index(*args)


def test_archive_stat_change(tmp_path):
    args = fixture(tmp_path)
    build_index(*args)
    source = RetailActionSource(*args)
    archive = args[0] / "data" / "train.tar"
    info = archive.stat()
    os.utime(archive, ns=(info.st_atime_ns, info.st_mtime_ns + 1_000_000_000))
    with pytest.raises(SourceError, match="stat changed"):
        source.read_pair("train", "000000")
    with pytest.raises(SourceError, match="identity changed"):
        RetailActionSource(*args)


def test_member_hash_mismatch_rolls_back_extraction(tmp_path):
    args = fixture(tmp_path, bad_hash=True)
    build_index(*args)
    source = RetailActionSource(*args)
    output = tmp_path / "clips"
    with pytest.raises(SourceError, match="SHA-256 mismatch"):
        source.extract_sample("train", "000000", output)
    assert not (output / "train" / "000000").exists()


def test_manifest_and_evidence_binding(tmp_path):
    args = fixture(tmp_path)
    build_index(*args)
    args[3].write_text("", encoding="utf-8")
    with pytest.raises(SourceError, match="evidence fingerprint"):
        RetailActionSource(*args)
    args[2].write_text(args[2].read_text(encoding="utf-8") + "\n", encoding="utf-8")
    with pytest.raises(SourceError, match="provenance mismatch"):
        RetailActionSource(*args[:3])


def test_probe_failure_is_explicit(tmp_path):
    args = fixture(tmp_path)
    build_index(*args)
    root, index, manifest, _ = map(str, args)
    result = subprocess.run([
        sys.executable, "-B", str(ROOT / "scripts" / "retailaction_source.py"), "--root", root,
        "--index", index, "--manifest", manifest, "probe", "validation", "000000", "--decode",
        "--ffprobe", str(tmp_path / "missing-ffprobe"),
    ], text=True, capture_output=True, check=False)
    assert result.returncode == 1
    assert "Media tool failed" in result.stderr
    assert not result.stdout


def test_decode_error_rejects_probe_result(tmp_path, monkeypatch):
    cli = runpy.run_path(str(ROOT / "scripts" / "retailaction_source.py"))

    def media(args, **_):
        if args[0] == "ffprobe":
            return subprocess.CompletedProcess(args, 0, '{"streams":[{"nb_frames":"32"}]}', "")
        return subprocess.CompletedProcess(args, 1, "", "corrupt bitstream")

    monkeypatch.setattr(subprocess, "run", media)
    with pytest.raises(SourceError, match="ffmpeg: corrupt bitstream"):
        cli["_probe_clip"](tmp_path / "invalid.mp4", "ffprobe", "ffmpeg")
