"""Xác nhận nhận dạng hồ sơ và đối chứng trước khi đọc nhãn."""
from copy import deepcopy
from unittest import TestCase
from scripts.core2 import admission, context_replay as driver


class Config(TestCase):
    def test_inputs(self):
        cfg = driver.config()
        self.assertEqual(12,len(cfg["modes"]))
        self.assertEqual(cfg["fitConditional"].keys(),driver.FOLDERS.keys())
        trial = dict(config=cfg,index={s:dict(files=dict.fromkeys(cfg["modes"]))
                                      for s in driver.gate.REFERENCES})
        admission.full(trial,"core2")
        broken = deepcopy(trial)
        broken["config"]["fitConditional"] = {}
        with self.assertRaises(ValueError):
            admission.full(broken,"core2")
        del trial["index"][driver.gate.R3]["files"]["border_live"]
        with self.assertRaises(ValueError):
            admission.full(trial,"core2")

    def test_compare(self):
        known = {m+"_"+s:dict(prediction="a") for m in ("control","past") for s in ("live","offline")}
        driver.compare(known,known)
        with self.assertRaises(ValueError):
            driver.compare(dict(known,past_live=dict(prediction="b")),known)
