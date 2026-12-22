"""Đối chiếu tệp nhánh, bằng chứng đầu vào, chống thay đổi sau đo."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from scripts.core2 import path_replay as driver, runtime


class TestReplay(TestCase):
    def test_replay_frozen_and_negative(self):
        with TemporaryDirectory() as tmp:
            folder,prior = Path(tmp)/"out",Path(tmp)/"parent"
            folder.mkdir()
            prior.mkdir()
            s = [[1,"1"],[2,"1"]]
            entry = [dict(id=name,x=0.,y=1.,sources=s) for name in ["x","y"]]
            inputs = [[entry[0]],[entry[1]]]
            pin = runtime.write(prior/"stable.json",inputs)
            trace = prior/"stable.jsonl.gz"
            trace.write_bytes(b"opaque evidence")
            ev = runtime.pin(trace)
            info = dict(meta=dict(fps=15),input="source",files=dict(stable=dict(
                        prediction=pin,evidence=ev,counts=dict(kept=4))))
            starts = [{tuple(token):0 for token in s} for _ in range(2)]
            result,times = driver.process(folder,prior,info,starts)
            expected = result["files"]
            self.assertEqual(set(expected),set(driver.model.MODES))
            self.assertEqual(expected["control"]["prediction"],pin)
            self.assertEqual(expected["consensus"]["counts"]["added"],1)
            self.assertEqual(expected["consensus"]["counts"]["kept"],4)
            self.assertEqual(times["elapsed"].keys(),expected.keys())
            self.assertEqual(result,driver.process(folder,prior,info,starts,verify=expected)[0])
            with self.assertRaises(FileExistsError):
                driver.process(folder,prior,info,starts)
            path = folder/"control-paths.json"
            path.write_bytes(path.read_bytes()+b" ")
            expected["control"]["paths"] = runtime.pin(path)
            with self.assertRaisesRegex(ValueError,"phát lại"):
                driver.process(folder,prior,info,starts,verify=expected)

    def test_config(self):
        cfg = driver.config()
        self.assertEqual(cfg["variant"],"stable")
        self.assertFalse(cfg["oracle"] or cfg["release"] or cfg["pilot"])
        self.assertTrue(all(m["wholeSession"] and not m["online"] for m in cfg["modes"].values()))
