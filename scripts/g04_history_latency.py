"""P01 · Đo sau khi nạp ID5 gap và chiếu chân. Không suy ra FPS toàn tuyến."""
import argparse
from datetime import datetime, timezone
from math import ceil, isfinite
from pathlib import Path
from statistics import median
import sys
from time import perf_counter, process_time
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
MODES = ("all_windows","context","joint","unanimous")


def summarize(rows):
    if not rows or not all(isfinite(v) and v > 0 for v in rows):
        raise ValueError("Mẫu thời gian rỗng hoặc không hợp lệ")
    return dict(n=len(rows),minimum=min(rows),p50=median(rows),maximum=max(rows),
                p95=sorted(rows)[ceil(.95*len(rows))-1] if len(rows)>=20 else None)


def peak_bytes():
    """Bộ nhớ thường trú đỉnh toàn tiến trình kể từ khi mở Python."""
    if sys.platform != "win32":
        import resource
        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss*(1 if sys.platform=="darwin" else 1024)
    import ctypes as ct
    from ctypes import wintypes as w
    class Counters(ct.Structure):
        _fields_ = [("size",w.DWORD),("faults",w.DWORD),("peak",ct.c_size_t),
                    ("rest",ct.c_size_t*7)]
    current = ct.WinDLL("kernel32").GetCurrentProcess
    current.restype = w.HANDLE
    info = ct.WinDLL("psapi").GetProcessMemoryInfo
    info.argtypes = [w.HANDLE,ct.POINTER(Counters),w.DWORD]
    info.restype = w.BOOL
    data = Counters()
    data.size = ct.sizeof(data)
    if not info(current(),ct.byref(data),data.size):
        raise OSError("Không lấy được bộ nhớ đỉnh")
    return data.peak


def schedule():
    for i in range(20):
        short = MODES[:3]
        order = short[i%3:]+short[:i%3]
        if i in (0,9,19):
            order = order[:i%3]+("unanimous",)+order[i%3:]
        yield from order


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--until",required=True)
    args = parser.parse_args()
    limit = datetime.fromisoformat(args.until)
    if limit.tzinfo is None:
        parser.error("Thiếu múi giờ")
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]
    from scripts import g04_phase_audit as audit, g04_history_study as trial
    from scripts import g04_history_stress as stress, g04_independent_study as joint
    from scripts.g04_restart_sweep import save, digest
    from scripts.simulation.market_ai_release import require
    run = trial.lab.run
    run.source.engine.torch.set_num_threads(1)
    read = run.source.read
    protocol = dict(T25=joint.pins(),T28=trial.atomic.pins(),T29=trial.pins())
    seals = dict(T25=stress.joint.T25,T28=audit.T28,T29=audit.T29)
    docs = {name:read(args.root/name/"seal.json",seal) for name,seal in seals.items()}
    keys = trial.lab.source.KEYS
    require(all(docs[k]["policy"] == protocol[k] and tuple(docs[k]["index"]) == keys for k in docs)
            and tuple(run.CFG["development"]) == keys and not set(keys).intersection(run.CFG["evaluation"]),
            "Sai chính sách")
    args.out.mkdir(parents=True,exist_ok=False)
    plan = dict(seals=seals,driver=digest(Path(__file__)),input="real",training=False,release=False,
                offline=True,physicalSyncVerified=False,order=list(schedule()),keys=list(keys),
                seconds="per clip after feet and ID5 gap", threads=1)
    save(args.out/"plan.json",plan)
    with (patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")),
          patch.object(trial.lab.source.audit,"references",side_effect=RuntimeError("Cấm nhãn"))):
        for key in keys:
            local,rig,_,meta = run.inputs(key)
            hz = meta["fps"]
            pins = {k:d["index"][key] for k,d in docs.items()}
            marker = pins["T29"]["files"]["id5_gap"]
            require(all(v["meta"]==meta and v["files"]["id5_gap"]==marker for v in pins.values())
                    and hz==15, "Sai phiên")
            base = read(args.root/"T29"/key/"id5_gap.json",marker)
            feet = list(trial.atomic.study.geometry.feet_by_tick(local,rig,len(base)))
            expected = {}
            for mode,name in zip(MODES,("T29","T29","T25","T28"),strict=True):
                folder = args.root/name/key
                expected[mode] = (read(folder/(mode+".json"),pins[name]["files"][mode]),
                                  read(folder/"events.json",pins[name]["log"])[mode]["fusion"])

            def run_once(mode):
                window = trial.atomic.study.windowed_fusion
                if mode=="joint":
                    return window.apply(base,feet,hz)
                if mode=="unanimous":
                    proposals = trial.atomic.atomic.candidates(base,feet,hz)
                    phases = [window.refine(base,feet,hz,enabled=True,past=10,lookahead=1,phase=i)[1]
                              for i in range(hz)]
                    return trial.atomic.atomic.refine(base,proposals,phases,enabled=True)
                return trial.method.refine(base,feet,hz,mode=mode)

            require(run_once("all_windows")==expected["all_windows"],"Sai lượt khởi động")
            rows = []
            for i,mode in enumerate(schedule()):
                if (limit-datetime.now(timezone.utc)).total_seconds() < (360 if mode=="unanimous" else 20):
                    raise TimeoutError("Dừng trước hạn, giữ số liệu đã kiểm")
                start = datetime.now(timezone.utc).isoformat()
                begin, cpu = perf_counter(), process_time()
                actual = run_once(mode)
                elapsed, taken = perf_counter()-begin, process_time()-cpu
                require(actual == expected[mode], "Thay đổi dự đoán hoặc sự kiện")
                row = dict(start=start,mode=mode,wall=elapsed,cpu=taken,peakBytes=peak_bytes(),frames=len(base))
                save(args.out/f"{key}-{i:03d}.json",row)
                rows.append(row)
                if mode=="unanimous":
                    print(key,mode,i,round(elapsed,3),flush=True)
            require(read(args.root/"T29"/key/"id5_gap.json",marker) == base, "Thay đổi dữ liệu đầu vào")
            summary = {mode:{field:summarize([r[field] for r in rows if r["mode"]==mode])
                             for field in ("cpu","wall")} for mode in MODES}
            save(args.out/(key+".json"),dict(summary=summary,peakBytes=peak_bytes(),frames=len(base)))
            print(key,[(k,round(v["wall"]["p50"],4)) for k,v in summary.items()],flush=True)
    require(digest(Path(__file__)) == plan["driver"] and
            protocol == dict(T25=joint.pins(),T28=trial.atomic.pins(),T29=trial.pins()),"Mã đã thay đổi")
    save(args.out/"verified.json",dict(files={p.name:digest(p) for p in args.out.glob("*.json")},
                                        release=False,peakBytes=peak_bytes()))


if __name__ == "__main__":
    main()
