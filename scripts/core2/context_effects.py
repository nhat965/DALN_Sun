"""D33. Tách tác động của K20 theo từng người, cùng chế độ và điểm bắt đầu."""
import argparse
from pathlib import Path

from . import context_quality as audit, runtime, gate, pair_proof, phase_seal, score, windows
from packages.core2 import conditional


def decision(key, baseline, report, common):
    effects = gate.influence(report,baseline)
    a,b = baseline["metrics"], report["metrics"]
    fixed = ("switches", "changesAfterGap", "duplicateTicks", "known_missing", "known_other")
    fields = fixed if key == gate.R3 else (*fixed,"other","missing")
    relevant = ("idf1", "idtp", *fields, "fragments", "tp", "fp", "fn", "strictMixed")
    gates = {k:b[k] <= a[k] for k in fields}
    gates.update(idf1=b["idf1"] >= a["idf1"]+(.01 if key == gate.R1 else 0),
                 phases=common["anyWorse"] == 0)
    if key == gate.R1:
        gates.update(multiple=sum(p["idtp"] > 0 for p in effects.values()) >= 2,
                     remaining=min(p["remainingIDTP"] for p in effects.values()) > 0)
    return dict(checked=gates, passed=all(gates.values()), people=effects,
                common=common, delta={k:b[k]-a[k] for k in relevant})


def examine(key,folder,item,scores):
    inputs = score.metric.cohort(key)
    if item["meta"] != inputs[0]:
        raise ValueError("Thay phiên")
    results = {}
    for side in ("live","offline"):
        base = "control_"+side
        stamps = item["files"]
        anchor = stamps[base]["prediction"]
        control = runtime.verify(folder/(base+".json"),anchor)
        check = pair_proof.PairedPhases(key,inputs,control,anchor)
        for arm in conditional.MODES:
            name = arm+"_"+side
            pin = stamps[name]["prediction"]
            rows = runtime.verify(folder/(name+".json"),pin)
            report = scores[name]
            gate.consistent(report)
            replay = score.evaluated(rows,inputs)[0]
            if any(replay[k] != report[k] for k in ("metrics","trajectories","extra")):
                raise ValueError("Sai kết quả chấm lại")
            phase = check.check(rows,pin,replay["metrics"])
            result = decision(key,scores[base],report,phase)
            if arm == "control":
                if any(result["delta"].values()) or phase["anyWorse"] or phase["lostStarts"] or phase["newStarts"]:
                    raise ValueError("Khác chính đối chứng")
            else:
                results[name] = result
                print(key,name,phase["anyWorse"],[v["idtp"] for v in result["people"].values()],
                      [k for k,v in result["checked"].items() if not v],flush=True)
    return results


def run(a01,root,out):
    score.audit.driver.engine.torch.set_num_threads(1)
    def config():
        return dict(seal=audit.TRIAL, proof=audit.PROOF, metrics=audit.METRICS, score=score.settings(),
                    driver=runtime.pin(Path(__file__)),
                    code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                          (audit,conditional,gate,pair_proof,phase_seal,windows)})
    cfg = config()
    seal,scores = audit.attest(a01,root)
    results = {k:examine(k,root/"K20"/k,item,scores[k]) for k,item in seal["index"].items()}
    passed = [m for m in results[gate.R1] if all(results[k][m]["passed"] for k in (gate.R0,gate.R1))]
    if cfg != config() or audit.attest(a01,root) != (seal,scores):
        raise ValueError("Đổi đầu vào")
    print(runtime.write(out,dict(config=cfg,development=passed,results=results,release=False)))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for field in ("a01","root","out"):
        cli.add_argument(field,type=Path)
    run(**vars(cli.parse_args()))
