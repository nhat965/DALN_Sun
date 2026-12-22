"""D09 · Bổ sung T25 và T29 vào cùng một lần đối chiếu cặp nguồn của D04."""
import argparse
from pathlib import Path
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import g04_source_diagnostics as audit, g04_history_stress as history
from scripts import g04_history_study as t29, g04_independent_study as t25
from scripts.simulation.market_ai_release import sha, require

EXTRA = ("joint","all_windows","context","prior")


def check_subset(original, current):
    """Kiểm đệ quy mọi mẫu số và từng bộ đếm chung, gồm cả số lần đổi ngược."""
    if isinstance(original,dict):
        require(isinstance(current,dict) and original.keys() <= current.keys(),"Thiếu chỉ số D04")
        for name, value in original.items():
            check_subset(value,current[name])
    else:
        require(original == current,"Không tái lập kết quả D04")


def audit_sources(folder):
    run = audit.study.run
    seals = dict(T20=audit.T20_SEAL,T25=history.joint.T25,T29=history.T29)
    models = dict(T20=audit.study.policy(),T25=t25.pins(),T29=t29.pins())
    stamps = {name:sha(Path(file)) for name,file in
              (("driver",__file__),("diagnostic",audit.__file__),("votes",audit.audit.__file__))}
    packages = {}
    expected = audit.MODES+EXTRA
    guard = RuntimeError("Chưa kiểm đủ dự đoán")
    with (patch.object(audit,"MODES",expected),
          patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=guard),
          patch.object(audit.audit,"references",side_effect=guard),
          patch.object(audit.audit.q,"references",side_effect=guard)):
        docs = {name:run.source.read(folder/name/"seal.json",pin) for name,pin in seals.items()}
        require(all(d["policy"] == models[k] and tuple(d["index"]) == audit.KEYS
                    for k,d in docs.items()) and tuple(run.CFG["development"]) == audit.KEYS
                and not set(audit.KEYS).intersection(run.CFG["evaluation"]), "Sai giao thức")
        for key in audit.KEYS:
            local, _, _, meta = run.inputs(key)
            base = docs["T20"]["index"][key]
            require(base["files"]["duel"] == run.parent_pin(key) and meta["fps"] == 15
                    and meta["physicalSyncVerified"] is False and tuple(sorted(local)) == audit.CAMERAS,
                    "Sai phiên")
            arms = {}
            for label, doc in docs.items():
                row = doc["index"][key]
                require(row["meta"] == meta and row["files"]["id5_gap"] == base["files"]["id5_gap"],
                        "Lệch đầu vào")
                root = folder/label/key
                run.source.read(root/"events.json",row["log"])
                for mode,pin in row["files"].items():
                    rows = run.source.read(root/(mode+".json"),pin)
                    if mode in expected and mode not in arms:
                        arms[mode] = rows
            packages[key] = meta["session"], local, audit.index_sources(local,arms)
    path = folder/"D04-T20-audit.json"
    old = history.read(path)
    require(old["seal"] == seals["T20"] and old["script"] == stamps["diagnostic"]
            and old["scorer"] == stamps["votes"], "Khác bộ chấm D04")
    results = {}
    with patch.object(audit,"MODES",expected):
        for key,(session,local,indexed) in packages.items():
            _, boxes = audit.audit.references(session)
            results[key] = audit.diagnostics(indexed,boxes,audit.audit.votes(local,boxes))
            check_subset(old["results"][key],results[key])
    return dict(study="D09",seal=history.T29,seals=seals,scripts=stamps,referenceD04=sha(path),
                input="real",reference="reconstructed",development=True,release=False,
                physicalSyncVerified=False,control="id5",floorMatching=False,
                metricEligible=False,results=results)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    audit.study.run.source.engine.torch.set_num_threads(1)
    print(audit.study.run.publish(args.out,audit_sources(args.root)))
