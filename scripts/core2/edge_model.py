"""Khóa recording và kiểm điều kiện mô hình K03. Không tham chiếu bộ chấm."""
from dataclasses import asdict
from pathlib import Path

from packages.core2 import link, graph, geometry, observations
from scripts.core2 import runtime, source, retail_geometry


def recording(key):
    return source.RECORDS[key].split("/")[0]


def fold(key):
    if key not in source.RECORDS:
        raise ValueError("Phiên ngoài thiết kế học cạnh")
    train = "retail0-c" if key == "64am-retail_1" else "64am-retail_1"
    if recording(train) == recording(key):
        raise ValueError("Trùng recording giữa fit và dự đoán")
    return train


def settings():
    modules = (source, retail_geometry, geometry, observations, graph, link, runtime)
    return dict(trace=source.TRACE, code={m.__name__: runtime.pin(Path(m.__file__)) for m in modules},
                contract=runtime.pin(Path(__file__)), inputs=link.SETS, noise=asdict(source.Noise()),
                graph=asdict(graph.GraphConfig()))


def read(root, pin, target, index):
    fit = runtime.verify(root/"fit.json", pin)
    train = fold(target)
    if (fit["train"] != train or fit["input"] != index[train]["trace"] or fit["release"] is not False
            or fit["recording"] != recording(train) or fit["config"] != canonical()
            or set(fit["models"]) != set(link.SETS)):
        raise ValueError("Sai nguồn, nhánh hoặc chồng phiên")
    return {k: link.Model(k, v["bias"], tuple(v["slopes"])) for k, v in fit["models"].items()}


def canonical():
    cfg = settings()
    cfg["inputs"] = {k: list(v) for k, v in cfg["inputs"].items()}
    return cfg
