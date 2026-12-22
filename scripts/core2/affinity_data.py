"""K18. Giao diện đầu vào dùng chung khi chưa có nhãn."""
from dataclasses import asdict
from pathlib import Path

from packages.core2 import affinity, axes, graph, observations, geometry, partition
from . import legacy, edge_model, runtime, source, stream, retail_geometry

BASE = "f77c33b75e706f9523d67aefe45be15a5d50d5a9d22935bbe66e9c2100c4932f"
TARGET = "D16-reconstructed"
DEV = ("retail0-c","64am-retail_1")


def config():
    return dict(trace=source.TRACE,control=BASE,release=False,l2=1.,fitLabel=TARGET,algorithm="K18-cross-view",
                features={k:list(v) for k,v in affinity.SETS.items()},graph=asdict(graph.GraphConfig()),
                geometry=dict(height=1.7,margin=2),noise=asdict(source.Noise()),legacy=legacy.config(),
                driver=runtime.pin(Path(__file__)), code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                (affinity,axes,graph,observations,geometry,partition,edge_model,runtime,source,stream,retail_geometry)})


def anchors(a01,root):
    records = source.index(a01)
    data = runtime.verify(root/"K01R/seal.json",BASE)
    raster = runtime.verify(a01/"seal.json",source.TRACE)["config"]["raster"]
    if (data["config"]["trace"]!=source.TRACE or data["config"]["release"] is not False or
            data["index"].keys()!=records.keys() or not data["config"]["modes"]["control"]["online"]):
        raise ValueError("Phiên hoặc giao thức K01R khác")
    for k,v in data["index"].items():
        if records[k]["meta"]!=v["meta"] or v["input"]!=records[k]["trace"]:
            raise ValueError("Sai phiên hoặc hiệu chuẩn")
    return records,dict(raster=raster,**config()["geometry"]),data["index"]


def verify_model(artifact, key, records, config_ref, trainer, targets):
    train = edge_model.fold(key)
    if (key not in records or train not in DEV or train!=artifact["train"]
            or artifact["recording"]!=edge_model.recording(train)
            or artifact["recording"]==edge_model.recording(key)
            or artifact["input"]!=records[train]["trace"] or artifact["spec"]!=config_ref
            or artifact["trainer"]!=trainer or runtime.digest(artifact["targets"])!=targets
            or artifact["release"] is not False or not 0<artifact["same"]<artifact["voted"]<=artifact["eligible"]
            or set(artifact["models"])!=set(affinity.SETS)):
        raise ValueError("Tham số chưa khóa hoặc học trên cùng recording")
    return {m:affinity.Model(m,tuple(z["coef"]),z["bias"]) for m,z in artifact["models"].items()}
