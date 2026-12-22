"""X01–02. So 15 video đơn và CITIC-MTMC, không chia sẻ trạng thái giữa các phiên."""
import argparse
from fractions import Fraction
from pathlib import Path
from unittest.mock import patch

from . import runtime, transfer_engine as engine, transfer_eval as scoring, transfer_capture as capture
from scripts import g04_real as real, real_citic_transfer as citic
from scripts.g04_history_latency import peak_bytes

HALL, DEV = capture.hall, capture.cav
OLD = "68dea6163ae192dd63492b52f63deb18b42cfd33e55a160ff301e398bbf53767"
CAV = "f813dd4906eb711d4a5b72a64474adfe3d966bb76b226b72a1073b8a3167edf2"
OLD_HALL = "86cfab629b2c25dc044a6e39741032d43dfebb9f284c7e751c4e50a749b03c8c"


def checked(source, stamp):
    seal = runtime.verify(source/"seal.json", stamp)
    cfg = runtime.verify(source/"config.json", seal["config"])
    if (cfg["detector"] != capture.cap.y.PIN or cfg["code"] != capture.code()
            or cfg["driver"] != runtime.pin(Path(capture.__file__))
            or cfg["protocol"] != runtime.pin(capture.POLICY) or cfg["release"] is not False
            or seal["release"] is not False or cfg["manifest"] != capture.HALL_MANIFEST
            or runtime.pin(DEV.f.manifest) != CAV):
        raise ValueError("Nguồn detector thay đổi")
    files = {}
    for key, path, n, rate, clock in capture.inventory():
        meta = seal["entries"][key]
        if (meta["clock"] != clock or meta["frames"] != n or meta["input"] != runtime.pin(path)
                or meta["rate"] != rate or meta["file"] != path.name):
            raise ValueError("Sai phiên, đồng hồ hoặc số khung")
        files[key] = path
    if len(files) != 17 or set(files) != seal["entries"].keys():
        raise ValueError("Thiếu video")
    return seal["entries"], files


def detections(folder, files, index, key):
    path = folder / f"transfer-{key}-y.json"
    meta = index[key]
    seal = runtime.verify(path.with_suffix(".seal"), meta["receipt"])
    frames, receipt = real.load(files[key], path, meta["frames"])
    if seal != receipt or receipt["sha"] != meta["data"] or receipt["source"] != meta["input"]:
        raise ValueError("Sai băm dự đoán")
    return frames


def image_project(height):
    scale = 6./height
    def project(row):
        _, l, _, r, b, score = row
        return (((l+r)*scale/2, b*scale), max(.05,score)**2)
    return project


def restore(local, frames):
    """Khôi phục hộp gốc kể cả khi đồ thị sắp lại thứ tự nguồn."""
    rows = []
    for boxes, frame in zip(local, frames, strict=True):
        lookup = {tuple(map(tuple,p["sources"])):p for p in frame}
        row = []
        for k,*_ in boxes:
            p = lookup.pop(((1,k),))
            row.append(dict(p, sources=[["cam",k]]))
        if lookup:
            raise ValueError("Thừa nguồn khi trả hộp")
        rows.append(row)
    return real.restore(local, rows)


def single(key, boxes, meta):
    old = runtime.verify(real.OUT/"seal.json", OLD)["clips"].get(key)
    rate = Fraction(meta["rate"])
    height = 360 if key.startswith("retail-") else 288
    scope = engine.observations.Scope("owner" if height == 360 else "CAVIAR",key,"uncalibrated",
                                     "image-height-6", (1,), round(rate))
    local, links = engine.local_tracks(boxes, rate, False)
    batch = engine.frames(scope, {1:(local,links)}, {1:(image_project(height),None)})
    result, info, times = engine.run(scope, batch, original_rate=rate)
    pred = {k:restore(local, r) for k,r in result.items()}
    if pred["prior"] != real.restore(local, real.inputs(local,height)):
        raise ValueError("Sai quy đổi hộp")
    if old:
        if old["seal"]["source"] != meta["input"] or old["clock"] != meta["rate"]:
            raise ValueError("Đối chứng cũ khác nguồn")
        info["parity"] = {}
        for m in ("duel","G04"):
            previous = runtime.verify(real.OUT/f"{key}-{m}.json", old["pins"][m])
            info["parity"][m] = previous == pred[m]
    return pred, info, times


def citic_floor(p):
    return 0 <= p[0] <= 30.6 and 0 <= p[1] <= 16.2


def rig_hall():
    return {i:citic.View(key) for i,key in enumerate(HALL.cams,1)}


def hall(streams, name):
    scope = engine.observations.Scope("CITIC-MTMC", "capture3-"+name, capture.HALL_MANIFEST,
                                     "publisher-floor", (1,2), 25)
    rig = rig_hall()
    projectors = {i:(cam.observe, cam.plane) for i,cam in rig.items()}
    with patch.object(engine.fusion, "on_floor", citic_floor):
        return engine.run(scope, engine.frames(scope, streams, projectors), floor=citic_floor)


def prior_hall():
    """Đối chứng phụ từ track đã niêm phong, không có chỉ số detector gốc."""
    seal = runtime.verify(HALL.out/"seal.json", OLD_HALL)
    if (seal["manifest"] != runtime.pin(HALL.manifest) or seal["driver"] != runtime.pin(Path(HALL.__file__))
            or seal["fps"] != 25 or seal["ticks"] != HALL.ticks or seal["tracker"] != HALL.tracker
            or seal["model"] != HALL.a.d.CFG["model"] or seal["config"] != runtime.pin(HALL.a.d.SPEC)):
        raise ValueError("Nguồn cũ CITIC không khớp")
    result = {}
    for i,key in enumerate(HALL.cams,1):
        local = runtime.verify(HALL.out/(key+".json"),seal["files"][key])
        if len(local) != HALL.ticks:
            raise ValueError("Thiếu khung cũ CITIC")
        # Không giả lập liên kết detector. Khóa quan sát ở đây là thứ tự track trong khung.
        links = [{p[0]:(j,False) for j,p in enumerate(row)} for row in local]
        result[i] = (local,links)
    return result


def roi_and_labels():
    rig = rig_hall()
    def inside(p):
        return any(HALL.cv.pointPolygonTest(v.polygon, (p["x"], p["y"]), False) >= 0 for v in rig.values())
    lines = HALL.asset("annotation:floor").read_text().splitlines()
    if len(lines) != 7631:
        raise ValueError("Sai số nhãn CITIC")
    truth = [[] for _ in range(HALL.ticks)]
    for line in lines:
        t, k, *_, x, y, z = line.split(",")
        if not 1 <= int(t) <= len(truth) or float(z) != 0:
            raise ValueError("Nhãn khác miền CITIC")
        p = dict(id=k, x=float(x), y=float(y))
        if inside(p):
            truth[int(t)-1].append(p)
    return inside,truth


def labels(key):
    if key.startswith("retail-"):
        return None
    if key in capture.EXTRA:
        stem, _, _, pin = capture.EXTRA[key]
        path = capture.EXTRA_DIR / (stem+".xml")
    else:
        record = runtime.verify(DEV.f.manifest, CAV)["assets"][2*DEV.f.clips.index(key)+1]
        path, pin = DEV.f.folder/record["file"], record["sha256"]
    if runtime.pin(path) != pin:
        raise ValueError("Nhãn CAVIAR bị thay")
    return path


def run(folder, stamp, out, part):
    capture.cap.torch.set_num_threads(1)
    out.mkdir(exist_ok=False, parents=True)
    cfg = scoring.config(Path(__file__), part, extra=[real,citic,HALL,DEV,capture])
    policy = runtime.write(out/"config.json", cfg)
    index, files = checked(folder, stamp)
    results, stats, times = {}, {}, {}
    if part == "citic":
        streams = {i:engine.local_tracks(detections(folder, files, index, key)[:HALL.ticks],25,False)
                   for i,key in enumerate(HALL.cams,1)}
        for name, data in (("CITIC-Y9",streams), ("CITIC-YX",prior_hall())):
            results[name], stats[name], times[name] = hall(data, name)
            stats[name]["linkage"] = "detector" if name == "CITIC-Y9" else "observed_track_index"
    else:
        for key in files:
            if key in HALL.cams:
                continue
            results[key], stats[key], times[key] = single(key, detections(folder,files,index,key),index[key])
            print("X01", key, stats[key]["kept"], stats[key].get("parity"), flush=True)
    receipt = {k:scoring.pins(v) for k,v in results.items()}
    seal = runtime.write(out/"seal.json", dict(policy=policy, source=stamp, old=OLD, oldHall=OLD_HALL,
                         predictions=receipt, diagnostics=stats, release=False))
    print("Đã chốt dự đoán", seal, flush=True)
    if part == "citic":
        inside, truth = roi_and_labels()
    scores = {}
    for key, pred in results.items():
        scoring.verify(pred, receipt[key])
        if part == "citic":
            scores[key] = scoring.floor(pred, truth, 25, inside=inside)
        else:
            scores[key] = scoring.single(pred, labels(key), key)
        scoring.verify(pred, receipt[key])
        print(key, [(k,m.get("IDF1",m.get("idf1")),m.get("IDSW",m.get("switches")),m["issued"])
                    for k,m in scores[key].items() if k in ("duel","K01R","K14R","K19")], flush=True)
    if (runtime.pin(out/"seal.json") != seal or scoring.config(Path(__file__), part, extra=[real,citic,HALL,DEV,capture]) != cfg
            or runtime.pin(folder/"seal.json") != stamp):
        raise ValueError("Thay đổi mã hoặc nguồn")
    runtime.write(out/"timing.json", dict(peakProcessBytes=peak_bytes(), timings=times))
    print(runtime.write(out/"metrics.json", dict(seal=seal, scores=scores, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("stamp")
    p.add_argument("out", type=Path)
    p.add_argument("part", choices=["citic","video"])
    run(**vars(p.parse_args()))
