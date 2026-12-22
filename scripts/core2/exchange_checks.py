"""K18. Kiểm chữ ký các nhánh, cả hồ sơ ngoại tuyến, trước khi đọc nhãn."""
from . import exchange_replay as driver, gate, runtime


def design(trial):
    gate.require(trial["config"]==driver.config() and trial["index"].keys()==gate.REFERENCES.keys(),
                 "Khác thiết kế hoặc thiếu phiên K18")
    expected = set(trial["config"]["modes"])
    for item in trial["index"].values():
        gate.require(set(item["files"])==expected and set(item)=={"files","meta","fit","input"},
                     "Sai tập nhánh hoặc thiếu hệ số K18")


def check_files(directory,files,controls):
    """Kiểm cả băm chứng cứ, đếm tĩnh và bảo toàn đối chứng."""
    for side in ("live","offline"):
        driver.chain.check(side,files["control_"+side],controls[side])
    anchor = files["control_live"]["counts"]
    for arm,parts in files.items():
        raw = parts["counts"]
        common = {"counts","evidence","prediction"}
        paths = {".json":parts["prediction"],".jsonl.gz":parts["evidence"]}
        gate.require(raw["changedXY"]==0 and all(raw[k]==anchor[k] for k in ("observations","kept")),
                     "Thay tập nguồn hoặc chiếu lại")
        if arm.endswith("_live"):
            gate.require(set(parts)==common|{"exchange","audit"} and set(parts["audit"])=={"decisions"}
                         and all(raw[k]==anchor[k] for k in ("groupsBefore","groupsAfter","outside","support")
                                 if k in anchor)
                         and raw["changedGroups"]==2*raw.get("move_applied",0),"Thiếu kiểm tra nhóm")
            paths["-exchange.jsonl.gz"] = parts["exchange"]
            paths["-decisions.jsonl.gz"] = parts["audit"]["decisions"]
        else:
            gate.require(arm.endswith("_offline") and set(parts)==common|{"decisions","segments","transitions"}
                         and parts["evidence"]==files[arm.removesuffix("_offline")+"_live"]["evidence"],
                         "Sai nhánh sau phiên")
            for field,suffix in (("decisions","moves"),("segments","segments"),("transitions","transitions")):
                paths["-"+suffix+".json"] = parts[field]
        for suffix,pin in paths.items():
            gate.require(runtime.pin(directory/(arm+suffix))==pin,"Sai băm "+arm+suffix)


def check(a01,root,folder,trial):
    design(trial)
    context = driver.inputs(a01,root)
    records,_,anchors,_ = context
    gate.require(trial["timing"]==runtime.pin(folder/"timing.json"),"Sai băm thời gian")
    for key,item in trial["index"].items():
        record = records[key]
        gate.require((item["input"],item["meta"])==(record["trace"],record["meta"])
                     and item["fit"]==driver.FITS[driver.edge_model.fold(key)],"Khác hệ số hoặc nguồn A01")
        check_files(folder/key,item["files"],anchors[key])
    return context
