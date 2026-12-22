"""X03. Chạy WILDTRACK trong RAM, chỉ lưu băm và thống kê tổng hợp."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
from time import perf_counter

from . import runtime

OLD = "2f32a6ee752259e026ca68351e4f1d7677fba25c4b6015d2175b365fd6a18018"


@contextmanager
def reader(archive, wt):
    """Không giải nén ra đĩa. Kiểm danh mục, băm và CRC từng mục đã đọc."""
    if archive.stat().st_size != wt.N or runtime.pin(archive) != wt.PIN:
        raise ValueError("Bản ZIP không khớp")
    stamp = archive.stat()
    with archive.open("rb") as f:
        items = list(wt.directory(f))
        index = {item[0]:item for item in items}
        if len(index) != len(items):
            raise ValueError("Lặp tên trong ZIP")
        def read(path):
            return wt.payload(f, *index["Wildtrack_dataset/"+path])
        yield read
    if archive.stat().st_mtime_ns != stamp.st_mtime_ns or archive.stat().st_size != stamp.st_size:
        raise ValueError("Gói thay đổi trong lần chạy")


def planes(w, matrix):
    inv = [w.np.linalg.inv(m) for m in matrix]
    def plane(u, v, z):
        q = inv[int(z > 0)] @ [3*u, 3*v, 1.]
        return q[:2]/q[2] if q[2] > 0 else None
    return plane


def model(engine, w, boxes, rig, name, calibration):
    cams = {int(c[1:]):c for c in w.CAMS}
    if list(cams) != list(range(1,8)) or set(cams.values()) != set(boxes):
        raise ValueError("Thiếu một trong bảy góc")
    scope = engine.observations.Scope("WILDTRACK",name,calibration,"wildtrack-m",tuple(cams),w.HZ)
    local = {i:engine.local_tracks(boxes[c],w.HZ,True) for i,c in cams.items()}
    projectors = {i:((lambda row, matrix=rig[c]: w.project(matrix,row)), planes(w,rig[c]))
                  for i,c in cams.items()}
    result, info, times = engine.run(scope,engine.frames(scope,local,projectors),floor=w.floor)
    # Chạy adapter G04 cũ độc lập để kiểm từng điểm và mã sau chuẩn tên camera.
    original, changes = w.track(boxes,rig)
    for arm, rows in original.items():
        canonical = [[dict(p, sources=[[int(c[1:]),k] for c,k in p["sources"]]) for p in frame] for frame in rows]
        if canonical != result[arm] or changes != info["duelInterventions"]:
            raise ValueError("Đối chứng lệch g04_wild")
    return result, info, times


def reference(w, read, ticks):
    truth = []
    for t in ticks:
        people = json.loads(read(f"annotations_positions/{t:08d}.json"))
        row = []
        for p in people:
            x,y = w.wt.coords(p["positionID"])
            row.append(dict(id=str(p["personID"]),x=x,y=y))
        if len(row) != len({p["id"] for p in row}):
            raise ValueError("Trùng người trong mốc nhãn")
        truth.append(row)
    return truth


def run(out,archive,smoke=False):
    if os.environ.get("SMARTSTORE_FORBID_MODEL_INFERENCE"):
        raise RuntimeError("Môi trường không cho phép suy luận")
    # Các module cũ tắt GPU khi import. Khởi tạo đúng thiết bị CUDA của tiến trình trước bước CPU.
    visible = os.environ.get("CUDA_VISIBLE_DEVICES")
    from scripts import abcd_capture as cap
    if not cap.torch.cuda.is_available():
        raise RuntimeError("Không tìm thấy GPU")
    cap.torch.cuda.init()
    from . import transfer_engine as engine, transfer_eval as scoring
    from scripts.g04_history_latency import peak_bytes
    if visible is None:
        os.environ.pop("CUDA_VISIBLE_DEVICES", None)
    else:
        os.environ["CUDA_VISIBLE_DEVICES"] = visible
    w = engine.wild
    out.mkdir(exist_ok=False, parents=True)
    w.torch.set_num_threads(1)
    w.cv.setNumThreads(1)
    w.torch.manual_seed(22012)
    w.torch.backends.cudnn.allow_tf32 = False
    if archive is None:
        archive = w.zipper.ZIP
    old_path = runtime.ROOT/"reports/generated/g04-wildtrack.json"
    if runtime.pin(old_path) != OLD:
        raise ValueError("Bản gốc WILDTRACK thay đổi")
    ticks = list(range(0,25 if smoke else 2000,5))
    if not smoke and ticks[-40:] != w.SPEC["scope"]["frames"]:
        raise ValueError("Lệch đoạn 40 mốc cuối")
    cases = {"smoke":0} if smoke else {"full":0,"last40":360}
    cfg = scoring.config(Path(__file__),"wildtrack")
    spec = runtime.write(out/"config.json",dict(config=cfg,seed=22012,detector=cap.y.PIN,
                         archive=w.zipper.PIN,torch=w.torch.__version__,gpu=w.torch.cuda.get_device_name(),
                         hz=w.HZ,cameras=w.CAMS,first=0,last=ticks[-1],step=5,old=OLD))
    predictions, info, timing = {}, {}, {}
    with reader(archive, w.zipper) as read:
        rig = {c:w.geometry(read,name) for c,name in w.CAMS.items()}
        calibration = runtime.digest({k:[h.tolist() for h in v] for k,v in rig.items()})
        t0 = perf_counter()
        boxes = w.detect(read,ticks)
        elapsed = perf_counter()-t0
        for key,start in cases.items():
            selected = {c:v[start:] for c,v in boxes.items()}
            predictions[key],info[key],timing[key] = model(engine,w,selected,rig,key,calibration)
            print("X03",key,info[key]["kept"],info[key]["duelInterventions"],flush=True)
        pins = {k:scoring.pins(r) for k,r in predictions.items()}
        seal = runtime.write(out/"seal.json",dict(config=spec,calibration=calibration,detections=runtime.digest(boxes),
                             predictions=pins,diagnostics=info,release=False))
        print("Đã chốt dự đoán",seal,flush=True)
        old = runtime.verify(old_path,OLD)
        scores, parity = {}, {}
        for key,start in cases.items():
            pred = predictions[key]
            scoring.verify(pred,pins[key])
            truth = reference(w,read,ticks[start:])
            scores[key] = scoring.floor(pred,truth,w.HZ)
            if not smoke:
                parity[key] = {}
                for arm, metrics in old[key]["runs"].items():
                    parity[key][arm] = all(scores[key][arm][k] == v for k,v in metrics.items())
                if old[key]["reference"] != sum(map(len,truth)) or old["detector"] != cap.y.PIN:
                    raise ValueError("Khác phạm vi gốc")
            scoring.verify(pred,pins[key])
            for arm,r in scores[key].items():
                print(key,arm,round(r["idf1"],6),r["switches"],r["changesAfterGap"],r["minorityRows"],
                      r["complete"],r["trials"],flush=True)
    if (runtime.pin(out/"seal.json") != seal or cfg != scoring.config(Path(__file__),"wildtrack")):
        raise ValueError("Sai niêm phong")
    runtime.write(out/"timing.json",dict(peakProcessBytes=peak_bytes(),peakGPU=cap.torch.cuda.max_memory_allocated(),
                  detectionSeconds=elapsed,timings=timing))
    print(runtime.write(out/"metrics.json",dict(seal=seal,scores=scores,parity=parity,release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("out",type=Path)
    p.add_argument("--archive",type=Path)
    p.add_argument("--smoke",action="store_true")
    run(**vars(p.parse_args()))
