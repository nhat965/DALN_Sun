"""An atomic, read-only replay database per sealed LT window. No customer or staff data."""
from __future__ import annotations

from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import time
import zlib

import numpy as np

from packages.dataset_manifest.freshretail import require, sha
from packages.dataset_manifest.inventory import reserve, study_root
from packages.dataset_manifest.retail_study import read_locked
from .inventory_index import publish
from .inventory_policy import PLAN, BASE, ORDER, LOCK, MEASURES, study

SCHEMA = 'inventory.allocation.1'


def encode(value):
    return json.dumps(value, allow_nan=False, separators=(',', ':'))


class Recorder:
    def __init__(self, db):
        self.db = db
        db.executescript("""
            PRAGMA max_page_count=120000;
            PRAGMA journal_mode=DELETE;
            CREATE TABLE metadata(doc TEXT) STRICT;
            CREATE TABLE weeks(week TEXT PRIMARY KEY, threshold REAL, factors TEXT, report TEXT) STRICT, WITHOUT ROWID;
            CREATE TABLE blocks(week TEXT, store INTEGER, keys TEXT, prior BLOB, current BLOB, status BLOB,
              metrics BLOB, PRIMARY KEY(week,store)) STRICT, WITHOUT ROWID;
            CREATE INDEX byStore ON blocks(store,week);
        """)
        self.weeks = {}
        self.count = 0

    def write(self, window, job, coeff, daily):
        start = job.dates[0]
        if start not in self.weeks:
            self.db.commit()
            self.weeks[start] = (job.threshold, coeff)
        require(self.weeks[start] == (job.threshold, coeff), 'Inconsistent week')
        rows = np.stack([daily[k] for k in PLAN['budgets']]).transpose(0, 2, 1, 3)
        require(0 <= rows.min() and rows.max() < 65536, 'Overflow')
        data = [a.tobytes(order='C') for a in [job.prior.astype('<f4'), job.values.astype('<f4'),
                                               job.status.astype('u1'), rows.astype('<u2')]]
        # Keep the score vectors directly addressable. Compress only the repeated daily counters.
        self.db.execute('INSERT INTO blocks VALUES(?,?,?,?,?,?,?)',
                        (start, job.store, encode(job.keys.tolist()), *data[:3], zlib.compress(data[3])))
        self.count += 1

    def finish(self, report, metadata):
        for start, (threshold, coeff) in self.weeks.items():
            totals = {k: v['weeks'][start]['arms'] for k, v in report['budgets'].items()}
            self.db.execute('INSERT INTO weeks VALUES(?,?,?,?)', (start, threshold, encode(coeff), encode(totals)))
        self.db.execute('INSERT INTO metadata VALUES(?)', (encode(metadata),))
        self.db.commit()
        require(self.db.execute('PRAGMA quick_check').fetchall() == [('ok',)], 'Invalid allocation database')


def build(name, choice):
    root = study_root()
    reserve(950_000_000)
    started = time.perf_counter()
    marker = root/('policy-'+name+'.json')
    report_path = root/('p5-'+name+'.json')
    meta = dict(version=SCHEMA, source=PLAN['sha256'], protocol=LOCK, window=name,
                revision=PLAN['revision'], code=choice['code'], variant=choice['selected'],
                budgets=PLAN['budgets'], arms=BASE+['P5'], measures=list(MEASURES), builder=sha(Path(__file__)))
    if marker.exists():
        try:
            doc = read_locked(marker)
            signature = doc['sha256']
            require(len(signature) == 64 and all(x in '0123456789abcdef' for x in signature), 'Invalid digest')
            db_path = root/('policy-'+name+'-'+signature+'.sqlite')
            if all(doc[k] == v for k, v in meta.items()) and not db_path.is_symlink() and sha(db_path) == signature \
                    and doc['reportSha256'] == sha(report_path):
                return dict(window=name, reused=True, sha256=signature)
        except (OSError, ValueError, TypeError, KeyError):
            pass
    with tempfile.NamedTemporaryFile(dir=root, suffix='.part', delete=False) as handle:
        temp = Path(handle.name)
    with closing(sqlite3.connect(temp)) as db:
        recorder = Recorder(db)
        report = study(name, choice['selected'], recorder)
        meta.update(reportSha256=sha(report_path), blocks=recorder.count, scoreBlock=report['block']['sha256'],
                    model=PLAN['modelSha256'], trace={k: r['trace'] for k, r in report['budgets'].items()})
        recorder.finish(report, meta)
    checksum = sha(temp)
    target = root/('policy-'+name+'-'+checksum+'.sqlite')
    if not target.exists():
        os.link(temp, target)
    require(not target.is_symlink() and sha(target) == checksum, 'Stored allocation index changed')
    temp.unlink()
    publish(marker, {**meta, 'sha256': checksum})
    return dict(window=name, sha256=checksum, reused=False, wallSeconds=time.perf_counter()-started,
                bytes=target.stat().st_size, blocks=recorder.count, reportSha256=meta['reportSha256'])


def run(choice):
    for name in ORDER[1:]:
        print(encode(build(name, choice)), flush=True)
