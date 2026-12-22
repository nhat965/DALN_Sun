"""Khóa recording và kiểm điều kiện mô hình K03. Không tham chiếu bộ chấm."""
from dataclasses import asdict
from pathlib import Path

from packages.core2 import link, graph, geometry, observations
from scripts.core2 import approvals, runtime, source, retail_geometry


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


def valid_config(cfg):
    """Cấu hình cũ chỉ được dùng cùng mô hình đã duyệt theo băm tách biệt."""
    current = canonical()
    return cfg == current or cfg == dict(current, contract=approvals.CONTRACT)


def validate_fit(fit, train, trace):
    required = {"label", "l2", "trainer", "targets", "train", "recording", "input", "release",
                "config", "models", "eligible", "voted", "positive"}
    if (set(fit) != required or fit["train"] != train or fit["input"] != trace or fit["release"] is not False
            or fit["recording"] != recording(train) or not valid_config(fit["config"])
            or set(fit["models"]) != set(link.SETS) or fit["label"] != "D16-reconstructed" or fit["l2"] != 1.
            or fit["trainer"] != approvals.TRAINER or runtime.digest(fit["targets"]) != approvals.TARGETS
            or not 0 < fit["positive"] < fit["voted"] <= fit["eligible"]):
        raise ValueError("Sai nguồn học, nhãn, bộ chấm hoặc điều kiện mô hình")


def read(root, pin, target, index):
    train = fold(target)
    if pin not in approvals.FIT[train]:
        raise ValueError("Mô hình chưa được duyệt cho recording này")
    fit = runtime.verify(root/"fit.json", pin)
    validate_fit(fit, train, index[train]["trace"])
    return {k: link.Model(k, v["bias"], tuple(v["slopes"])) for k, v in fit["models"].items()}


def canonical():
    cfg = settings()
    cfg["inputs"] = {k: list(v) for k, v in cfg["inputs"].items()}
    return cfg
