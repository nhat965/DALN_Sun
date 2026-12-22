"""D11 · Cặp phiếu hộp và mọi mốc bám sau hợp quyết định T33."""
import argparse
from pathlib import Path
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from scripts import g04_union_stress as stress, g04_union_study as trial
from scripts import g04_follow_transitions as follow
from scripts.simulation.market_ai_release import sha, require

PHASES = "d4693ec41d469273e95125d198476b56bc792c03ee63db1d49b2ff4c131672ff"
D09 = "ae256c2851e5e7e2865a862e46bde5997e5db65d3e4b44c6b11746b5188cea45"
source = follow.source


def run(root):
    engine = trial.lab.run
    engine.source.engine.torch.set_num_threads(1)
    read = engine.source.read
    phases = read(root/"D03-T33-audit.json",PHASES)
    prior = read(root/"D09-T29-audit.json",D09)
    parent = read(root/"T20"/"seal.json",source.T20_SEAL)
    folder = root/"T33"
    seal = read(folder/"seal.json",stress.T33)
    methods = ("duel","id5","id5_gap",*trial.MODES)
    require(phases["seal"]==stress.T33 and sha(folder/"metrics.json")==phases["metrics"]==stress.SCORES
            and seal["policy"]==trial.pins() and not phases["release"]
            and tuple(seal["index"])==source.KEYS==tuple(engine.CFG["development"])
            and not set(source.KEYS).intersection(engine.CFG["evaluation"])
            and prior["scripts"]["diagnostic"]==sha(Path(source.__file__))
            and prior["scripts"]["votes"]==sha(Path(source.audit.__file__)), "Sai phạm vi")
    verified = {}
    forbidden = RuntimeError("Chưa kiểm dữ liệu")
    with (patch.object(source,"MODES",methods),
          patch.object(source.audit,"references",side_effect=forbidden),
          patch.object(engine.source.engine.m.rw,"RetailGroundTruth",side_effect=forbidden)):
        for key,entry in seal["index"].items():
            local,_,_,meta = engine.inputs(key)
            old = parent["index"][key]
            require(old["meta"]==entry["meta"]==meta and
                    entry["files"]["id5_gap"]==old["files"]["id5_gap"] and
                    meta["fps"]==15 and not meta["physicalSyncVerified"], "Lệch luồng")
            arms = {name:read(root/"T20"/key/(name+".json"),old["files"][name])
                    for name in ("duel","id5")}
            arms.update({mode:read(folder/key/(mode+".json"),pin) for mode,pin in entry["files"].items()})
            read(folder/key/"events.json",entry["log"])
            verified[key] = meta,local,arms,source.index_sources(local,arms)
    results = {}
    with patch.object(source,"MODES",methods):
        for key,(meta,local,arms,index) in verified.items():
            truth, boxes = source.audit.references(meta["session"])
            evidence = source.diagnostics(index,boxes,source.audit.votes(local,boxes))
            reference = prior["results"][key]
            for axis in ("temporal","crossCamera"):
                for field,record in evidence[axis]["total"].items():
                    if isinstance(record,dict) and "counts" in record:
                        previous = reference[axis]["total"][field]
                        require(previous["opportunities"]==record["opportunities"] and all(
                            previous["counts"][m]==record["counts"][m] for m in ("duel","id5","id5_gap",
                                                                                 "all_windows","context")),
                            "Khác D09")
            horizon = phases["horizonSeconds"]*meta["fps"]
            data = phases["results"][key]["arms"]
            before = follow.links(arms["id5_gap"],truth)
            changes = {}
            for mode in ("strict_union","context_union"):
                changes[mode] = {}
                for phase, counts in follow.transitions(before,follow.links(arms[mode],truth),horizon).items():
                    def original(name):
                        return data[name]["total"] if phase=="total" else data[name]["phases"][0]
                    changes[mode][phase] = follow.verify(counts,original("id5_gap"),original(mode),horizon)
            results[key] = dict(evidence,transitions=changes)
            print(key,evidence["temporal"]["total"]["globalChange"]["counts"],flush=True)
    require(trial.pins()==seal["policy"], "Thay mã khi chấm")
    return dict(study="D11",control="id5_gap",input="real",reference="reconstructed",independent=False,
                physicalSyncVerified=False,seal=stress.T33,phases=PHASES,d09=D09,results=results,
                script=sha(Path(__file__)),transitions=sha(Path(follow.__file__)),release=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    print(trial.lab.run.publish(args.out,run(args.root)))
