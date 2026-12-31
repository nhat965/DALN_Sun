"""Pinned, public Site03 only. Existing scenario 007 and shared calibrations stay read-only."""
import argparse
import hashlib
import json
import os
import shutil
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

REPO = Path(__file__).resolve().parents[1]
CFG = json.loads((REPO / "configs/research/site03-replay-continuity-1.json").read_text("utf8"))
MANIFEST = json.loads((REPO / "datasets/manifests/perceive-site03-scenario007.json").read_text("utf8"))


def check(ok, message):
    if not ok:
        raise ValueError(message)


def verify(file, expected, size=None):
    check(file.is_file() and not file.is_symlink(), "Missing or linked " + file.name)
    check((0 < file.stat().st_size <= 20_000_000) if size is None else file.stat().st_size == size,
          "Wrong size " + file.name)
    with file.open("rb") as handle:
        check(hashlib.file_digest(handle, "sha256").hexdigest() == expected, "Digest mismatch " + file.name)


def safe(file):
    check(file.is_absolute() and file.resolve() == file, "Resource must have a canonical absolute path")
    for parent in (file, *file.parents):
        check(not parent.is_symlink() and not parent.is_junction(), "Refuse link or junction")
    return file


def secondary(dest, name, expected, size):
    f = safe(dest / name)
    if f.exists():
        verify(f, expected, size)
        return
    url = CFG["source"] + "/resolve/" + CFG["revision"] + "/testcases/" + CFG["secondary"] + "/" + name
    for attempt in range(3):
        entries = list(dest.iterdir())
        check(all(p.is_file() and not p.is_symlink() for p in entries), "Unexpected public staging contents")
        cap = size or 50_000
        check(sum(p.stat().st_size for p in entries) + cap < 100_000_000, "Site03 staging reservation")
        check(shutil.disk_usage(dest).free > 1_500_000_000 + cap, "Insufficient staging reserve")
        try:
            with urllib.request.urlopen(url, timeout=90) as remote:
                check(urlsplit(remote.url).scheme == "https", "Insecure redirect")
                with tempfile.NamedTemporaryFile(dir=dest, delete=False, suffix=".part") as tmp:
                    while block := remote.read(2 ** 20):
                        check(tmp.tell() + len(block) <= cap, "Unexpected download size")
                        tmp.write(block)
            incoming = Path(tmp.name)
            verify(incoming, expected, size)
            os.link(incoming, f)
            incoming.unlink()
            return
        except (TimeoutError, ConnectionError, urllib.error.URLError):
            if attempt == 2:
                raise
            time.sleep(2 + attempt)


def prepare(existing, stage):
    check(CFG['source'] == 'https://huggingface.co/datasets/prcvlabs/multiview-retail-tracking' and
          CFG['revision'] == '6cf0e1066653f7efe1d0aae5c49860b19ef9a6e5' and
          CFG['license'] == MANIFEST['license'] == 'CC-BY-NC-4.0' and
          CFG['secondary'] == '006_site03_tracks', 'Unexpected public scope')
    check(existing.name == 'perceive' and safe(existing).is_dir(), 'Use the verified public perceive root')
    check(stage.name == 'Perceive-Site03' and not safe(stage).is_relative_to(REPO), 'External Perceive-Site03 root')
    for parent in (stage, *stage.parents):
        check(not (parent / '.git').exists(), 'Keep video staging outside Git')
    verify(safe(existing / MANIFEST["manifest_file"]), CFG['referenceManifest'])
    verify(safe(existing / MANIFEST["scene_calibration_file"]), CFG['sceneSha256'])
    for entry, camera, cal in zip(MANIFEST['cameras'], CFG['order'], CFG['calibration'], strict=True):
        check(entry['id'] == camera and camera.startswith("C0001") and camera.isidentifier(), 'Camera order')
        verify(safe(existing / entry['calibration']), cal)
        verify(safe(existing / entry['video']), entry['sha256'])
    case = safe(existing / 'testcases' / CFG['secondary'])
    # This root is exclusively for 006. Never republish the canonical files.
    stage.mkdir(parents=True, exist_ok=True)
    for name, digest, size in [
        ('manifest.json', CFG['secondaryManifest'], None),
        *[(cid + '.mp4', sha, n) for cid, sha, n in
          zip(CFG['order'], CFG['secondarySha256'], CFG['secondaryBytes'], strict=True)],
    ]:
        if safe(case / name).exists():
            verify(case / name, digest, size)
        else:
            secondary(stage, name, digest, size)
        print('Verified 006', name, digest, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--existing', required=True, type=Path)
    parser.add_argument('--stage', type=Path, default=Path('D:/SmartStore_Datasets/Perceive-Site03'))
    args = parser.parse_args()
    prepare(args.existing, args.stage)
