"""Q10. Kiểm khóa bằng chứng sau chạy, cả hai ô đối chứng của K17R."""
from copy import deepcopy
from unittest import TestCase

from scripts.core2 import factorial, tabulate


def setup():
    all_files, logs, activations = {}, {}, {}
    for name, route in factorial.stages.ROUTES.items():
        fields = {"grouping":route.grouping, "support":route.support, "fusion":route.fusion}
        logs[name] = {k:factorial.runtime.digest((route.grouping,v)) for k,v in fields.items()}
        activations[name] = dict(changed=3*int(name!="control"),interpolated=4*int(name!="control"),
                                 **{k:3*int(v) for k,v in fields.items()})
        for side in ("live","offline"):
            all_files[name+"_"+side] = dict(counts=dict(changedXY=3*int(route.fusion)),position="a"*64)
    return dict(files=all_files,activity=activations,stages=logs)


class CatalogTest(TestCase):
    def test_completeness(self):
        modes = ["control","views"]+sorted(set(factorial.stages.ROUTES)-{"control","views"})
        cfg = dict(factorial.config(modes),pilot=False)
        sealed = dict(index=dict.fromkeys(factorial.source.RECORDS),config=cfg)
        tabulate.verify_design(sealed)
        for key,value in (("pilot",True),("routes",{"control":{}}),("arbitrationPoints","support")):
            with self.assertRaises(ValueError):
                tabulate.verify_design(dict(sealed,config={**cfg,key:value}))
        with self.assertRaises(ValueError):
            tabulate.verify_design(dict(sealed,index={"retail0-c":{}}))

    def test_exchange_logs(self):
        live = dict(prediction="a",evidence="b",audit={"decisions":"c"},counts={},exchange="d")
        after = dict(prediction="z",evidence="b",decisions="e",segments="f",transitions="g",counts={})
        tabulate.expected_files("K18",live,"axis_live")
        tabulate.expected_files("K18",after,"axis_offline")
        with self.assertRaises(ValueError):
            tabulate.expected_files("K18",dict(after,exchange="d"),"axis_offline")
        with self.assertRaises(ValueError):
            tabulate.expected_files("K18",dict(live,position="e"),"axis_live")
        del live["exchange"]
        with self.assertRaises(ValueError):
            tabulate.expected_files("K18",live,"axis_live")

    def test_stamps_and_clocks(self):
        original = setup()
        tabulate.verify_stages(original,deepcopy(original),4)
        for field,name,token,value in (("stages","edges","support","a"*64),
                                       ("stages","control","grouping","a"),
                                       ("activity","filter","support",0),
                                       ("files","views_offline","position","b"*64),
                                       ("files","control_live","position","c"*64)):
            copy = deepcopy(original)
            copy[field][name][token] = value
            with self.assertRaises(ValueError):
                tabulate.verify_stages(copy,original,4)
        with self.assertRaises(ValueError):
            tabulate.verify_stages(original,original,5)
        copy = deepcopy(original)
        for k in ("activity","stages"):
            del copy[k]["filter"]
        for k in ("filter_live","filter_offline"):
            del copy["files"][k]
        with self.assertRaises(ValueError):
            tabulate.verify_stages(copy,original,4)
