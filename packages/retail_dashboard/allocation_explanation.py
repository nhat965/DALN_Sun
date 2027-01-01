"""TreeSHAP at the original 50K train origins, independent of policy and outcomes.

Only the main three-hour model for each week is explained. Index every score
meeting that week's cutoff, including checks that no policy actually issued.
"""
from contextlib import closing
from pathlib import Path
import hashlib
import sqlite3
import time

import numpy as np

from packages.dataset_manifest.freshretail import PAIRS, batches, digest, public_root, require, write_json
from packages.dataset_manifest.retail_study import (
    FOLDS, PROTOCOL_SHA, check_disk, code_sha, file_ref, guard, read_fold, read_locked,
)
from . import retail_explanation
from .allocation_forecast import WEEK, input_signature
from .retail_features import FEATURES, Panel, examples
from .retail_models import Predictor

SCHEMA = "retail.allocation.tree.v1"
CHUNK = 512
LIMIT = 64 * 1024 * 1024
SLOTS = 7 * 13


def binding(meta, model):
    fold = meta["fold"]
    params = model["parameters"]
    require(fold in FOLDS and meta["split"] == "train" and meta["inputSha256"] == input_signature(fold)
            and digest(params) == meta["modelSha256"] and digest(params["primary"]) == meta["primarySha256"]
            and params["features"] == list(FEATURES) and params["threshold"] == meta["threshold"],
            "Forecast or explanation runtime changed")
    code = code_sha(__file__, retail_explanation.__file__)
    fields = {k: meta[k] for k in ("fold", "revision", "dataSha256", "modelSha256", "primarySha256",
                                   "threshold", "foldSha256")}
    return dict(fields, schemaVersion=SCHEMA, mode="RESEARCH_ONLY", split="train", protocolSha256=PROTOCOL_SHA,
                codeSha256=code, horizon=3, units="log_odds", method="TreeSHAP", features=list(FEATURES),
                layout="ordinal*91 + day*13 + hour-6, float32le[12]")


def open_parts(path, signature):
    require(not path.is_symlink() and not Path(str(path)+"-journal").is_symlink(), "Unsafe explanation path")
    db = sqlite3.connect(path)
    try:
        db.executescript("""
            PRAGMA trusted_schema=OFF;
            PRAGMA synchronous=FULL;
            PRAGMA page_size=16384;
            PRAGMA max_page_count=4096;
            CREATE TABLE IF NOT EXISTS source(signature TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS reasons(k INTEGER PRIMARY KEY, payload BLOB NOT NULL CHECK(length(payload)=48));
            CREATE TABLE IF NOT EXISTS batches(start INTEGER PRIMARY KEY, n INTEGER, checksum TEXT, error INTEGER);
        """)
        require(db.execute("PRAGMA page_size").fetchone() == (16384,), "Wrong explanation index")
        with db:
            existing = db.execute("SELECT signature FROM source").fetchall()
            if not existing:
                require(not db.execute("SELECT 1 FROM reasons LIMIT 1").fetchone(), "Unsigned index")
                db.execute("INSERT INTO source VALUES (?)", (signature,))
            else:
                require(existing == [(signature,)], "Explanation checkpoint belongs to a different input")
        return db
    except Exception:
        db.close()
        raise


def records(source, panel, d, cutoff):
    start = int(panel.ordinal[0])
    count = len(panel.ordinal)
    frozen = source.execute("SELECT ordinal,store,product,slots FROM series WHERE ordinal>=? AND ordinal<? "
                            "ORDER BY ordinal", (start, start+count)).fetchall()
    require(np.array_equal([r[:3] for r in frozen], np.column_stack((panel.ordinal, panel.keys[:, [1, 6]]))),
            "Wrong store or SKU at forecast origin")
    scores = np.frombuffer(b"".join(r[3] for r in frozen), dtype=WEEK)["score"]
    rows = examples(panel, 3, d, d+7)
    indices = (rows["ordinal"]-start, rows["day"]-d, rows["slot"])
    risk = scores[indices]
    require(np.count_nonzero(scores >= 0) == len(rows) and np.all((risk >= 0) & (risk <= 1)),
            "Forecast coverage mismatch")
    keep = risk >= np.float32(cutoff)
    keys = rows["ordinal"]*SLOTS + indices[1]*13 + indices[2]
    return keys[keep], rows["x"][keep], risk[keep]


def block_hash(keys, values):
    h = hashlib.sha256(np.asarray(keys, dtype="<i4").tobytes())
    h.update(values)
    return h.hexdigest()


def explain_block(output, tree, start, count, keys, features, scores):
    prior = output.execute("SELECT n,checksum,error FROM batches WHERE start=?", (start,)).fetchone()
    if prior:
        parts = output.execute("SELECT k,payload FROM reasons WHERE k>=? AND k<? ORDER BY k",
                               (start*SLOTS, (start+count)*SLOTS)).fetchall()
        require(prior[0] == len(keys) and np.array_equal([k for k, _ in parts], keys)
                and prior[1] == block_hash(keys, b"".join(b for _, b in parts)), "Corrupt explanation batch")
        return prior
    if len(keys):
        values = tree.predict(features, pred_contrib=True, num_threads=3)
        packed, error = retail_explanation.pack(features, values, scores)
    else:
        packed, error = np.empty((0, 12), dtype="<f4"), 0.
    receipt = (len(keys), block_hash(keys, packed.tobytes()), int(np.ceil(error*1e12)))
    with output:
        output.executemany("INSERT INTO reasons VALUES (?,?)",
                           ((int(k), v.tobytes()) for k, v in zip(keys, packed, strict=True)))
        output.execute("INSERT INTO batches VALUES(?,?,?,?)", (start, *receipt))
    return receipt


def explain_fold(root, fold, batch_limit=None):
    require(fold in FOLDS and (batch_limit is None or 1 <= batch_limit <= 100), "Invalid explanation scope")
    guard()
    meta = read_fold(root, fold)
    model = read_locked(root / f"d{fold}-model.json", meta["inputSha256"])
    fields = binding(meta, model)
    signature = digest(fields)
    db_path, descriptor = (root / f"d{fold}-reasons.{ext}" for ext in ("sqlite", "json"))
    if descriptor.exists():
        complete = read_locked(descriptor, signature)
        checksum = complete.pop("checksum")
        require(checksum == digest(complete) and fields.items() <= complete.items()
                and file_ref(db_path) == complete["index"], "Changed explanation index")
        return dict(complete, checksum=checksum)
    # Only a verified, last-written descriptor makes a finished database visible.
    check_disk(root, LIMIT + 8_000_000)
    tree = Predictor(model["parameters"]["primary"]).trees["boost_history"]
    uri = (root / f"d{fold}.sqlite").as_uri()+"?mode=ro&immutable=1"
    began = time.perf_counter()
    results = []
    with closing(sqlite3.connect(uri, uri=True)) as db, closing(open_parts(db_path, signature)) as output:
        db.executescript("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA cache_size=-4096;")
        require(db.execute("SELECT signature FROM source").fetchall() == [(meta["signature"],)], "Index mismatch")
        for start, keys, (values,), _ in batches(public_root(), include_eval=False, size=CHUNK):
            guard()
            panel = Panel(np.arange(start, start+len(keys)), keys, values)
            args = records(db, panel, fold, meta["threshold"])
            results.append(explain_block(output, tree, start, len(keys), *args))
            if len(results) % 10 == 0 or start + len(keys) == PAIRS:
                print(f"d{fold} explained {start+len(keys)}/{PAIRS} pairs in {time.perf_counter()-began:.1f}s", flush=True)
            if len(results) == batch_limit and start+len(keys) < PAIRS:
                return {"status": "PARTIAL", "fold": fold, "batches": len(results), "inputSha256": signature}
        total = sum(x[0] for x in results)
        require(0 < total <= meta["origins"] and len(results) == (PAIRS+CHUNK-1)//CHUNK
                and output.execute("SELECT count(*) FROM reasons").fetchone() == (total,)
                and output.execute("PRAGMA quick_check").fetchone() == ("ok",), "Incomplete explanations")
    artifact = dict(fields, inputSha256=signature, batches=len(results), blocksSha256=digest(results),
                    signals=total, maxErrorTimes1e12=max(x[2] for x in results), index=file_ref(db_path))
    require(artifact["maxErrorTimes1e12"] <= 1_000_000 and artifact["index"]["bytes"] <= LIMIT,
            "Unexpected reconstruction error or index size")
    artifact["checksum"] = digest(artifact)
    write_json(descriptor, artifact)
    return artifact
