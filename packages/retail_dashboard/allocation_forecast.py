"""Chronological training and sealed hourly score blocks. No v1 holdout reads."""
from __future__ import annotations

import datetime as dt
import hashlib
import os
import platform
import sqlite3
import time
from contextlib import closing
from pathlib import Path

import lightgbm
import numpy as np
import pyarrow
import sklearn
from scipy.special import expit, logit
from sklearn.linear_model import LogisticRegression

from packages.dataset_manifest import freshretail as source
from packages.dataset_manifest.freshretail import (
    HOURS, PAIRS, REPO, REV, TRAIN, batches, digest, public_root, require, write_json,
)
from packages.dataset_manifest.retail_study import (
    DAY0, FOLDS, PROTOCOL, PROTOCOL_SHA, SCHEMA, check_disk, code_sha, file_ref, guard, read_fold, read_locked,
)
from . import retail_features, retail_metrics, retail_models
from .retail_features import FEATURES, SEED, Panel, assemble, examples, training_data
from .retail_metrics import choose_threshold
from .retail_models import Predictor, fit_model

# All offsets are little endian. A store read is bounded by its published catalog.
# Keep the previous week independent from the outcome week, including in transfer.
WEEK = np.dtype([("stock", "u1", (7, 16)), ("sale", "<f8", (7, 16)),
                 ("score", "<f4", (7, 13)), ("early", "<f4", (7, 13)),
                 ("activity", "u1", 7), ("discounted", "u1", 7)])
PRIOR_BYTES = 7 * 13 * 4
LAYOUT = "allocation.week.le.v2"
CHUNK = 2048


def input_signature(d):
    require(d in FOLDS, "Unregistered rolling origin")
    return digest({"protocol": PROTOCOL_SHA, "fold": d, "data": TRAIN["sha256"],
                   "code": code_sha(__file__, source.__file__, retail_features.__file__,
                                    retail_metrics.__file__, retail_models.__file__,
                                    REPO / "requirements/retail-intelligence.lock.txt"),
                   "runtime": [platform.python_version(), np.__version__, pyarrow.__version__,
                               sklearn.__version__, lightgbm.__version__]})


def logits(score):
    return logit(np.clip(score.astype(np.float64), 1e-6, 1-1e-6))


def train_fold(root, d, signature):
    path = root / f"d{d}-model.json"
    if path.exists():
        saved = read_locked(path, signature)
        require(digest(saved["parameters"]) == saved["modelSha256"], "Model checkpoint drift")
        return saved
    guard()
    fit, calibration = training_data(public_root())
    train = assemble(fit, 3, 7, d-7, fitting=True)
    valid = assemble(calibration, 3, d-7, d)
    require(len(train) and len(valid) and train["day"].max() < d-7 and valid["day"].max() < d
            and max(train["slot"].max(), valid["slot"].max()) <= 12
            and (train["lead"] >= 0).all() and (valid["lead"] >= 0).all(), "Open label across boundary")
    fit_stores = np.unique(fit.keys[:, 1])
    threshold_stores = np.unique(calibration.keys[:, 1])
    require(len(fit.ordinal) == 2048 and len(threshold_stores) == 69 and (fit_stores % 11 != 0).all()
            and (fit.keys[:, 6] % 11 != 0).all() and (threshold_stores % 13 == 3).all(), "Cohort drift")
    # v1 learner and grid, re-fitted at each origin. The auxiliary task changes
    # the training target only after the original model and cutoff are fixed.
    model, _ = fit_model(train)
    primary = {"boost_history": model["boost_history"]}
    scores = Predictor(primary).predict("boost_history", valid["x"])
    threshold = choose_threshold(valid["lead"], scores)
    primary_sha = digest(primary)
    guard()
    train["lead"] = train["lead"] >= 2
    early, _ = fit_model(train)
    secondary = {"boost_history": early["boost_history"]}
    raw = Predictor(secondary).predict("boost_history", valid["x"])
    mapping = LogisticRegression(random_state=SEED, max_iter=200).fit(
        logits(raw)[:, None], valid["lead"] >= 2)
    require(mapping.n_iter_[0] < 200, "Early calibration failed")
    params = {"primary": primary, "early": secondary, "calibration": [float(mapping.coef_[0, 0]),
              float(mapping.intercept_[0])], "features": list(FEATURES), "threshold": threshold}
    saved = {"inputSha256": signature, "parameters": params, "modelSha256": digest(params),
             "primarySha256": primary_sha, "fitStores": fit_stores.tolist(),
             "thresholdStores": threshold_stores.tolist(), "fitPairs": len(fit.ordinal),
             "thresholdPairs": len(calibration.ordinal), "fitRows": len(train), "calibrationRows": len(valid),
             "fitOrdinalsSha256": digest(fit.ordinal.tolist()), "thresholdOrdinalsSha256": digest(calibration.ordinal.tolist()),
             "calibrationScoreSha256": hashlib.sha256(scores.astype("<f4").tobytes()).hexdigest()}
    write_json(path, saved)
    return saved


class RollingPredictor:
    def __init__(self, parameters):
        require(parameters["features"] == list(FEATURES), "Feature order changed")
        self.main = Predictor(parameters["primary"])
        self.early = Predictor(parameters["early"]) if "early" in parameters else None
        self.calibration = parameters.get("calibration")

    def predict(self, panel, d, *, history, weekday0=3):
        """No label, activity or end-of-day field is passed to either predictor."""
        count = len(panel.ordinal)
        primary = np.full((count, 7, 13), -1, dtype="<f4")
        early = np.full_like(primary, -1)
        for offset in range(0, count, 128):
            part = panel.select(slice(offset, offset+128))
            rows = examples(part, 3, d, d+7)
            if not len(rows):
                continue
            if weekday0 != 3:  # LT starts on Monday, 50K on Thursday
                rows["x"][:, 1] = (rows["day"] + weekday0) % 7
            r = np.searchsorted(part.ordinal, rows["ordinal"])
            require(np.array_equal(part.ordinal[r], rows["ordinal"]), "Unsorted source ordinal")
            pos = (offset + r, rows["day"]-d, rows["slot"])
            primary[pos] = self.main.predict("boost_history", rows["x"])
            if not history and self.early:
                raw = self.early.predict("boost_history", rows["x"])
                weight, intercept = self.calibration
                early[pos] = expit(logits(raw)*weight + intercept)
        observed = panel.values["stock"][:, d:d+7, HOURS][:, :, :13] == 0
        require(((primary >= 0) == observed).all() and np.isfinite(primary).all() and primary.max() <= 1,
                "Primary score coverage")
        if not history and self.early:
            require(((early >= 0) == observed).all() and np.isfinite(early).all() and early.max() <= 1,
                    "Early score coverage")
        return primary, early


def series_block(panel, predictor, d, weekday0=3):
    week = np.empty(len(panel.ordinal), dtype=WEEK)
    data = panel.values[:, d:d+7]
    week["stock"], week["sale"] = data["stock"][:, :, HOURS], data["sale"][:, :, HOURS]
    week["activity"], week["discounted"] = data["activity"], data["discount"] < 1
    week["score"], week["early"] = predictor.predict(panel, d, history=False, weekday0=weekday0)
    return week


def open_writer(path, signature):
    """Transactional progress. An interrupted batch is invisible after recovery."""
    require(not path.is_symlink() and not Path(str(path)+"-journal").is_symlink(), "Unsafe checkpoint")
    db = sqlite3.connect(path, timeout=5)
    try:
        # A 1,750-byte WITHOUT ROWID record overflows a default 4 KiB
        # SQLite index page. The measured 16 KiB layout keeps slots local.
        db.executescript(f"""
            PRAGMA page_size=16384;
            PRAGMA trusted_schema=OFF;
            PRAGMA synchronous=FULL;
            PRAGMA cache_size=-8192;
            CREATE TABLE IF NOT EXISTS source(signature TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS prior(store INTEGER, product INTEGER, scores BLOB NOT NULL
                CHECK(length(scores)={PRIOR_BYTES}), PRIMARY KEY(store, product)) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS series(store INTEGER, product INTEGER, ordinal INTEGER UNIQUE,
                category INTEGER, slots BLOB NOT NULL CHECK(length(slots)={WEEK.itemsize}),
                PRIMARY KEY(store,product)) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS batches(start INTEGER PRIMARY KEY, n INTEGER, checksum TEXT, origins INTEGER);
        """)
        require(db.execute("PRAGMA page_size").fetchone() == (16384,), "Unknown index page size")
        with db:
            entries = db.execute("SELECT signature FROM source").fetchall()
            if not entries:
                db.execute("INSERT INTO source VALUES(?)", (signature,))
            else:
                require(entries == [(signature,)], "Index belongs to another version")
        return db
    except Exception:
        db.close()
        raise


def insert_prior(db, panel, risk):
    db.executemany("INSERT INTO prior VALUES(?,?,?)",
                   ((int(key[1]), int(key[6]), scores.tobytes()) for key, scores in zip(panel.keys, risk, strict=True)))


def insert_series(db, panel, week):
    db.executemany("INSERT INTO series VALUES(?,?,?,?,?)", (
        (int(key[1]), int(key[6]), int(i), int(key[5]), row.tobytes())
        for key, i, row in zip(panel.keys, panel.ordinal, week, strict=True)))


def batch_digest(db, offset, count):
    # Recompute from SQLite on resume, including the row identities and all scores.
    stream = db.execute("""SELECT s.store, s.product, s.ordinal, s.category, s.slots, p.scores
        FROM series s JOIN prior p USING(store,product)
        WHERE ordinal >= ? AND ordinal < ? ORDER BY ordinal""", (offset, offset+count))
    h = hashlib.sha256()
    n = 0
    for store, sku, ordinal, category, week, prior in stream:
        require(ordinal == offset+n, "Checkpoint row gap")
        h.update(np.array([store, sku, ordinal, category], dtype="<i4").tobytes())
        h.update(week)
        h.update(prior)
        n += 1
    require(n == count, "Incomplete batch")
    return h.hexdigest()


def seal_index(root, tag, meta):
    db_path = root / (tag + ".sqlite")
    tmp = root / (tag + "-building.sqlite")
    require(not db_path.exists() and not db_path.is_symlink(), "Index already published")
    # The descriptor is committed last. A crash before publication resumes
    # from the completed building file or from the pending descriptor.
    meta.update(schemaVersion=SCHEMA, protocolSha256=PROTOCOL_SHA, policyVersion=PROTOCOL["policyVersion"],
                layout=LAYOUT, weekBytes=WEEK.itemsize, historyBytes=PRIOR_BYTES,
                model=file_ref(root / (tag + "-model.json")), index={**file_ref(tmp), "name": db_path.name})
    meta["foldSha256"] = digest(meta)
    pending = root / (tag + "-publishing.json")
    write_json(pending, meta)
    os.rename(tmp, db_path)
    os.rename(pending, root / (tag + ".json"))
    return meta


def published(root, tag, signature, fold):
    path = root / (tag + ".json")
    pending = root / (tag + "-publishing.json")
    if not path.exists() and pending.exists():
        data = read_locked(pending, signature)
        tmp = root / (tag + "-building.sqlite")
        db = root / (tag + ".sqlite")
        if not db.exists():
            require(file_ref(tmp)["sha256"] == data["index"]["sha256"], "Interrupted publication mismatch")
            os.rename(tmp, db)
        require(file_ref(db) == data["index"], "Publication mismatch")
        os.rename(pending, path)
    if path.exists():
        meta = read_fold(root, fold)
        require(meta["inputSha256"] == signature, "Fold input changed. Use another study root.")
        return meta


def forecast(root, d):
    guard()
    begin = time.perf_counter()
    signature = input_signature(d)
    tag = f"d{d}"
    # Verify source even if the published job can be reused.
    source.verify_file(public_root(), TRAIN)
    ready = published(root, tag, signature, d)
    if ready:
        return ready
    check_disk(root, 200_000_000)
    model = train_fold(root, d, signature)
    print(f"{tag} fit through {d-8}, cutoff={model['parameters']['threshold']:.2f}, "
          f"model={model['modelSha256'][:12]}", flush=True)
    predictor = RollingPredictor(model["parameters"])
    binding = digest([signature, model["modelSha256"]])
    with closing(open_writer(root / (tag + "-building.sqlite"), binding)) as db:
        records = []
        for off, keys, (values,), _ in batches(public_root(), include_eval=False, size=CHUNK):
            guard()
            count = len(keys)
            saved = db.execute("SELECT n,checksum,origins FROM batches WHERE start=?", (off,)).fetchone()
            if saved:
                require(saved[0] == count and saved[1] == batch_digest(db, off, count), "Invalid resume block")
                records.append(saved)
                continue
            panel = Panel(np.arange(off, off+count), keys, values)
            prior, _ = predictor.predict(panel, d-7, history=True)
            week = series_block(panel, predictor, d)
            n = int((week["score"] >= 0).sum())
            with db:
                insert_prior(db, panel, prior)
                insert_series(db, panel, week)
                checksum = batch_digest(db, off, count)
                db.execute("INSERT INTO batches VALUES(?,?,?,?)", (off, count, checksum, n))
            records.append((count, checksum, n))
            print(f"{tag} {off+count}/{PAIRS} series, {time.perf_counter()-begin:.1f}s", flush=True)
        stores = [r[0] for r in db.execute("SELECT DISTINCT store FROM series ORDER BY store")]
        external = [s for s in stores if s % 11 == 0 and s % 13 != 3]
        require(len(stores) == 898 and sum(row[0] for row in records) == PAIRS
                and not set(external).intersection(model["fitStores"] + model["thresholdStores"]),
                "Invalid panel or store overlap")
        require(db.execute("PRAGMA quick_check").fetchone() == ("ok",), "SQLite integrity error")
    return seal_index(root, tag, {
        "inputSha256": signature, "fold": d, "revision": REV, "split": "train", "dataSha256": TRAIN["sha256"],
        "firstDate": (DAY0+dt.timedelta(days=d)).isoformat(), "threshold": model["parameters"]["threshold"],
        "modelSha256": model["modelSha256"], "primarySha256": model["primarySha256"],
        "stores": len(stores), "externalStores": len(external), "pairs": PAIRS,
        "origins": sum(row[2] for row in records), "blocksSha256": digest(records),
        "signature": binding, "auxiliary": True,
    })
