"""S02b · Kiểm sai phạm vi giữa các lô kiểm soát bằng dữ liệu synthetic."""
from copy import deepcopy
from pathlib import Path
import tempfile
import unittest
from scripts import g04_handoff_sweep as s


def samples(root, *, kind="single", fault=None):
    folders=[]
    for k in ("native","bijective","single"):
        folder=root/k
        folders.append(folder)
        sub=folder/"case"
        sub.mkdir(parents=True)
        data=sub/"0.zlib"
        data.write_bytes(b"synthetic")
        row=dict(idsSHA256="ref",actions=dict(differentKey=0,unknown=0,sameKey=0),issues=[])
        trial=dict(arms={m:deepcopy(row) for m in ("off","strict","subset")})
        index=dict(scope="scope",meta="meta",duel="duel",observations="rows",local="hash",
                   files=[s.base.digest(data)])
        if k==kind:
            if fault=="source":
                index["local"]="other"
            if fault=="unknown":
                trial["arms"]["subset"]["actions"]["unknown"]=1
            if fault=="gate":
                trial["arms"]["strict"].update(issues=["introduced"],idsSHA256="bad")
            if fault=="action":
                trial["arms"]["strict"]["actions"]["sameKey"]=2
        seal=dict(policy=dict(protocol=4),kind=k,bins=1,block=0,index=dict(case=index))
        s.base.save(folder/"seal.json",seal)
        result=dict(natural=row,trials=[trial])
        s.base.save(folder/"metrics.json",dict(seal=s.base.digest(folder/"seal.json"),results=dict(case=result)))
    return folders


class Control(unittest.TestCase):
    def test_valid(self):
        with tempfile.TemporaryDirectory() as tmp:
            p,saved=s.controls(*samples(Path(tmp)))
            self.assertEqual(p["protocol"],4)
            self.assertEqual(len(saved),3)

    def test_drift(self):
        for kind,fault in (("single","source"),("single","unknown"),("single","gate"),
                           ("bijective","action"),("native","source")):
            with self.subTest(kind=kind,fault=fault),tempfile.TemporaryDirectory() as tmp:
                with self.assertRaises(ValueError):
                    s.controls(*samples(Path(tmp),kind=kind,fault=fault))
