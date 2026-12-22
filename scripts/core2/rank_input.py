"""Khóa dữ liệu cho liên kết đoạn K06. Không đọc nhãn hay mô hình K03."""
from dataclasses import asdict
from pathlib import Path

from . import approvals, edge_model, intervals, runtime, source
runtime.bootstrap()
from packages.core2 import ranking, trajectory, offline

PARENT = approvals.CONTROL
ARM = "joint_causal"
SHIFTS = (0, 5, 10)


def config():
    modules = (ranking, trajectory, offline, intervals, intervals.intervals, runtime, source, edge_model, approvals)
    return dict(code={m.__name__: runtime.pin(Path(m.__file__)) for m in modules},
                inputDriver=runtime.pin(Path(__file__)), trace=source.TRACE, parent=PARENT, arm=ARM,
                config=asdict(ranking.CONFIG), features={k: list(ranking.features(k)) for k in ranking.MODES},
                shifts=list(SHIFTS))


def check(a01, folder):
    data = runtime.verify(folder/"seal.json", PARENT)
    sources = source.index(a01)
    if set(sources) != set(data["index"]) or data["config"]["trace"] != source.TRACE:
        raise ValueError("Sai dữ liệu đầu vào")
    for key, item in data["index"].items():
        if item["input"] != sources[key]["trace"] or item["meta"] != sources[key]["meta"]:
            raise ValueError("Sai phiên")
        spec = item["files"][ARM]
        if (runtime.pin(folder/key/(ARM+".json")) != spec["prediction"]
                or runtime.pin(folder/key/(ARM+".jsonl.gz")) != spec["evidence"]):
            raise ValueError("Đầu vào chưa được xác minh")
    return data["index"]


def series(a01, folder, key, item):
    meta = item["meta"]
    rows = runtime.verify(folder/key/(ARM+".json"), item["files"][ARM]["prediction"])
    data = intervals.history(a01/key/"source.jsonl.gz", meta)
    parts = intervals.intervals.collect(rows, data, meta["fps"], whole=True)
    return rows, parts
