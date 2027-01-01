"""Build a bounded optional weekly projection, published only after exact ledger replay."""
import base64
from contextlib import closing
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import time
import zlib

from packages.dataset_manifest.freshretail import REPO, require
from packages.dataset_manifest.inventory import guard, reserve, study_root
from .inventory_index import checked_artifact, contract, install_database, publish

NAME = "capacity-test-shop"
COMMAND = ["node", "scripts/build_inventory_capacity.mjs"]


def decode(payload, signature):
    inflater = zlib.decompressobj(-15)
    data = inflater.decompress(payload, 2_000_001)
    require(len(data) <= 2_000_000 and inflater.eof and not inflater.unused_data and
            sha256(data).hexdigest() == signature, "Invalid weekly frame")
    return json.loads(data)


def materialize(db, config):
    db.executescript("""
        PRAGMA max_page_count=11500;
        CREATE TABLE frames(day TEXT PRIMARY KEY, digest TEXT NOT NULL, payload BLOB NOT NULL) STRICT, WITHOUT ROWID;
        CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
    """)
    eligible = count = 0
    opening = sha256()
    with subprocess.Popen([*COMMAND, "build"], cwd=REPO, stdout=subprocess.PIPE) as job:
        try:
            require(json.loads(job.stdout.readline(16384)) == config, "Source changed")
            for day in config["dates"]:
                guard()
                date, signature, encoded = job.stdout.readline(1_400_000).strip().split(b" ")
                payload = base64.b64decode(encoded, validate=True)
                require(date.decode() == day and len(payload) <= 1_000_000, "Unexpected close")
                frame = decode(payload, signature.decode())
                require(frame["date"] == day and len(frame["rows"]) == config["products"], "Frame mismatch")
                for row in frame["rows"]:
                    count += 1
                    opening.update(row["snapshot"].encode("ascii"))
                    eligible += "issue" not in row
                db.execute("INSERT INTO frames VALUES(?,?,?)", (day, signature.decode(), payload))
                print(day, count, "known,", eligible, "eligible", flush=True)
            require(not job.stdout.read(1) and job.wait(timeout=60) == 0, "Truncated weekly projection")
        except BaseException:
            if job.poll() is None:
                job.terminate()
            raise
    prior = config["expected"]
    require(prior["catalogOrigins"] == count and prior["eligible"] == eligible and
            prior["openingDigest"] == opening.hexdigest(), "Ledger replay changed")
    metadata = dict(contract=config)
    db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(metadata, separators=(",", ":")),))
    db.commit()
    require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Weekly index integrity")
    return metadata


def build_projection(root, config):
    # A non-resumable projection has no claim on a previous build's scratch files.
    # install_database unlinks the stage on success, retaining its immutable link.
    with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as tmp:
        staged = Path(tmp.name)
        identity = staged.stat(follow_symlinks=False)
    try:
        with closing(sqlite3.connect(staged)) as db:
            metadata = materialize(db, config)
        return install_database(staged, NAME, metadata)
    finally:
        try:
            current = staged.stat(follow_symlinks=False)
        except FileNotFoundError:
            pass
        else:
            if (current.st_dev, current.st_ino) == (identity.st_dev, identity.st_ino):
                staged.unlink()


def run():
    start = time.perf_counter()
    root = study_root()
    source, _ = checked_artifact(root, "test-shop", {"contract": contract("test-shop")})
    config = json.loads(subprocess.check_output([*COMMAND, "contract"], cwd=REPO, timeout=60))
    forecast, _ = checked_artifact(root, "forecast-test-shop", {
        "dataset": "test-shop", "source": source["sha256"], "version": config["forecastVersion"]})
    require(config["source"] == source["sha256"] and config["forecast"] == forecast["sha256"] and
            len(config["dates"]) == 39 and config["products"] == source["summary"]["products"], "Source mismatch")
    try:
        doc, path = checked_artifact(root, NAME, {"contract": config})
        reused = True
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, RecursionError):
        # 11,500 SQLite pages plus rollback journal and metadata.
        reserve(100_000_000)
        doc, path = build_projection(root, config)
        publish(root / (NAME+".json"), doc)
        reused = False
    return dict(reused=reused, bytes=path.stat().st_size, sha256=doc["sha256"], builder=config["builder"],
                wallSeconds=time.perf_counter()-start, **config["expected"])


if __name__ == "__main__":
    print(json.dumps(run(), indent=2))
