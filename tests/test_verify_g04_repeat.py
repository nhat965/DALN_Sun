"""Hai lượt synthetic có thời gian khác nhau. Từ chối đổi kết quả."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from scripts import verify_g04_repeat as trial


class TestRepeat(unittest.TestCase):
    def setUp(self):
        space=TemporaryDirectory()
        self.addCleanup(space.cleanup)
        self.a,self.b=Path(space.name)/"a",Path(space.name)/"b"
        for i,root in enumerate((self.a,self.b)):
            session=root/"test"
            session.mkdir(parents=True)
            for name in ("events","method"):
                (session/(name+".json")).write_bytes(b"[]")
            pin=trial.digest(session/"events.json")
            seal=dict(at=f"2026-12-22T01:00:0{i}Z",policy=dict(release=False),
                      index=dict(test=dict(files=dict(method=pin),log=pin)))
            (root/"seal.json").write_text(json.dumps(seal))
            score=dict(seal=trial.digest(root/"seal.json"),release=False,status="BLOCKED",
                       results=dict(test=dict(method=dict(switches=2))))
            (root/"metrics.json").write_text(json.dumps(score))
        params=patch.multiple(trial,PIN=trial.digest(self.a/"seal.json"),SCORE=trial.digest(self.a/"metrics.json"))
        params.start()
        self.addCleanup(params.stop)

    def test_new_timestamp(self):
        self.assertEqual(trial.compare(self.a,self.b),(1,1))
        with self.assertRaises(ValueError):
            trial.compare(self.a,self.a)

    def test_changed_score(self):
        p=self.b/"metrics.json"
        data=trial.read(p)
        data["results"]["test"]["method"]["switches"]=1
        p.write_text(json.dumps(data))
        with self.assertRaises(ValueError):
            trial.compare(self.a,self.b)

    def test_changed_predictions(self):
        (self.b/"test/method.json").write_bytes(b"[0]")
        with self.assertRaises(ValueError):
            trial.compare(self.a,self.b)
