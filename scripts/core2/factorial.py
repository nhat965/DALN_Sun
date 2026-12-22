"""K17. Tách ảnh hưởng của tọa độ mới lên cạnh, bộ lọc và tâm. Không đọc nhãn."""
import argparse
from dataclasses import asdict
from pathlib import Path
from time import perf_counter

from packages.core2 import stages, projection
from . import segment_replay as parent, segment_input as io, fit_proof, stage_run, legacy, source, stream, runtime
from scripts.g04_history_latency import peak_bytes


PARENT = "64a9ec783a3bd712cf61f5d6372180e8e00f99eafa598260fb3c6f67dcf1786a"


def config(modes):
    base = parent.settings(modes)
    return dict(base, driver=runtime.pin(Path(__file__)), ancestor=PARENT, parent=base["driver"],
                codeStages={m.__name__:runtime.pin(Path(m.__file__)) for m in (stages, stage_run, fit_proof)},
                routes={k:asdict(stages.ROUTES[k]) for k in modes}, arbitrationPoints="fusion")


def inputs(a01, root):
    records, linked, _ = parent.inputs(a01, root)
    fit_proof.check(root, records)
    baseline = runtime.verify(root/"K16R/seal.json", PARENT)
    if (baseline["config"] != parent.settings(parent.segment.MODES)
            or records.keys() != baseline["index"].keys()):
        raise ValueError("Khác điều kiện K16R")
    for k, item in baseline["index"].items():
        if (item["meta"] != records[k]["meta"] or item["input"] != records[k]["trace"]
                or item["fit"] != parent.FIT[io.edge_model.fold(k)] or item["linked"] != linked["index"][k]["linked"]):
            raise ValueError("Đổi đầu vào đối chứng")
    return records, linked, baseline["index"]


def valid(keys, modes):
    if (not keys or not set(keys)<=source.RECORDS.keys() or not modes or modes[:2]!=["control","views"]
            or any(len(set(x))!=len(x) for x in (keys, modes)) or not set(modes)<=stages.ROUTES.keys()):
        raise ValueError("Sai giao thức nhân tố")


def require_design(keys, modes):
    valid(keys, modes)
    if set(keys) != source.RECORDS.keys() or set(modes) != stages.ROUTES.keys():
        raise ValueError("Chưa đủ tám ô hoặc ba phiên")


def check_control(mode, pair, original):
    if mode in ("control","views"):
        for suffix in ("_live","_offline"):
            name = mode+suffix
            if pair[name] != original[name]:
                raise ValueError("Đổi đối chứng "+name+" "+str([k for k in pair[name] if
                                                               pair[name][k]!=original[name].get(k)]))


def run(a01, out, root, keys, modes, pilot=False):
    (valid if pilot else require_design)(keys, modes)
    data = inputs(a01, root)
    records, proof, previous = data
    cfg = dict(config(modes), pilot=pilot)
    out.mkdir(exist_ok=False)
    index, timing = {}, {}
    with legacy.protected():
        stamp, cal, *models = legacy.load()
        classifier = stream.retail_support(*models[:2])
        for key in keys:
            folder = out/key
            folder.mkdir()
            row = records[key]
            bound = proof["index"][key]
            scope, cams = source.profile(key, row, cal, stamp)
            estimator = parent.load(root, key, records)["views"]
            files, times, hashes, activity = {}, {}, {}, {}
            for mode in modes:
                log = folder/(mode+"_live-position.jsonl.gz")
                start = perf_counter()
                engine = stages.Pipeline(scope, stages.ROUTES[mode], classifier)
                observations = io.stream(a01, root, key, scope, cams, records, proof)
                with legacy.trace.output_trace(log) as writer:
                    transform = parent.Transform(scope, cams, None if mode=="control" else estimator, writer)
                    pair, costs, hashes[mode], activity[mode] = stage_run.replay(folder, mode, scope, row, observations,
                                                               models, transform, engine)
                if transform.applied!=(0 if mode=="control" else bound["flags"][projection.SWAP]):
                    raise ValueError("Sai số nội suy")
                pair[mode+"_live"]["position"] = runtime.pin(log)
                check_control(mode, pair, previous[key]["files"])
                costs[mode+"_offline"]["auditTotal"] = perf_counter()-start
                files.update(pair)
                times.update(costs)
            stage_run.compare_arms(files, hashes)
            stage_run.validate_activity(files, activity, bound["flags"][projection.SWAP])
            index[key] = dict(meta=row["meta"],input=row["trace"],files=files, stages=hashes, activity=activity,
                              linked=bound["linked"],fit=parent.FIT[io.edge_model.fold(key)])
            timing[key] = dict(modes=times)
    if not pilot:
        require_design(list(index), modes)
    if cfg!=dict(config(modes), pilot=pilot) or inputs(a01,root)!=data:
        raise ValueError("Mã, dữ liệu hoặc hệ số thay đổi")
    lock = runtime.write(out/"timing.json",dict(results=timing,peakBytes=peak_bytes()))
    print(runtime.write(out/("pilot.json" if pilot else "seal.json"),dict(config=cfg,index=index,timing=lock)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for k in ("a01","out","root"):
        parser.add_argument(k,type=Path)
    parser.add_argument("--keys",nargs="+",choices=source.RECORDS,default=list(source.RECORDS))
    parser.add_argument("--modes",nargs="+",choices=stages.ROUTES,
                        default=["control","views"]+[v for v in stages.ROUTES if v not in ("control","views")])
    parser.add_argument("--pilot",action="store_true",help="Chỉ chạy thử, không niêm phong để chấm")
    run(**vars(parser.parse_args()))
