"""R24. Chỉ chấm lần chạy nghiên cứu hoàn chỉnh, không thay bộ chấm đã khóa."""
import argparse
from pathlib import Path

from . import gate, runtime


def has_exchange(trial):
    return ("exchange" in trial["config"] or trial["config"].get("change")=="fixed-support-v1"
            or any("exchange" in f for item in trial["index"].values() for f in item["files"].values()))


def full(trial, strategy):
    cfg, sessions = trial["config"], trial["index"]
    gate.require(cfg.get("pilot",False) is False and cfg["release"] is False and not cfg.get("oracle")
                 and cfg["algorithm"]==strategy and sessions.keys()==gate.REFERENCES.keys(),
                 "Từ chối lần chạy thử, oracle hoặc thiếu phiên")
    gate.require(bool(cfg["modes"]) and all(s["files"].keys()==cfg["modes"].keys() for s in sessions.values()),
                 "Khác số nhánh giữa các phiên")
    if "routes" in cfg or "arbitrationPoints" in cfg:
        from . import tabulate
        tabulate.verify_design(trial)
    if cfg.get("change")=="conditional-group-v1" or "fitConditional" in cfg:
        from . import context_replay
        gate.require(cfg==context_replay.config(),"Sai thiết kế điều kiện K20")
    elif has_exchange(trial):
        from . import exchange_checks
        exchange_checks.design(trial)


def checked(a01, folder, pin, strategy="core2", *, assets=None):
    trial = runtime.verify(folder/"seal.json",pin)
    full(trial,strategy)
    from . import score
    result = score.validate(a01,folder,pin,strategy)
    gate.require(result[0]==trial,"Đổi niêm phong")
    if trial["config"].get("change")=="conditional-group-v1":
        from . import context_replay
        context_replay.check(a01,assets or folder.parent,folder,trial)
    elif has_exchange(trial):
        from . import exchange_checks
        exchange_checks.check(a01,assets or folder.parent,folder,trial)
    if "routes" in trial["config"]:
        from . import factorial, tabulate
        base = assets or folder.parent
        parent = runtime.verify(base/"K16R/seal.json",factorial.PARENT)
        p02 = runtime.verify(base/"P02/seal.json",factorial.io.P02)
        for k,s in trial["index"].items():
            before = parent["index"][k]
            bound = p02["index"][k]
            gate.require(all(s[v]==before[v] for v in ("meta","input","linked","fit")) and
                         s["linked"]==bound["linked"]==runtime.pin(base/"P02"/k/"linked.jsonl.gz"),
                         "Khác nguồn trung gian")
            tabulate.verify_stages(s,before,bound["flags"][factorial.projection.SWAP])
    return result


def run(a01, folder, pin, out, stage, *, algorithm="core2", assets=None):
    if out.exists():
        raise ValueError("Đã có đầu ra")
    trial,_ = checked(a01,folder,pin,algorithm,assets=assets)
    from . import score, windows
    if stage=="metrics":
        score.measure(a01,folder,pin,out,algorithm)
    elif stage=="phases":
        gate.require(a01.name=="A01","Sai thư mục nguồn gốc")
        windows.run(a01.parent,folder,pin,out,list(trial["config"]["modes"]),algorithm)
    else:
        raise ValueError("Sai bước chấm")


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("a01","folder","pin","out"):
        p.add_argument(name,type=str if name=="pin" else Path)
    p.add_argument("stage",choices=("metrics","phases"))
    p.add_argument("--algorithm",choices=("core2","graph_duel"),default="core2")
    p.add_argument("--assets",type=Path)
    run(**vars(p.parse_args()))
