"""D14R. Kiểm độc lập thành phần cặp, chuyển tiếp và cùng điểm bắt đầu sau niêm phong."""
import argparse
from pathlib import Path

from . import exact_phases, gate, intervals, pair_changes as diff, pair_index, ray_audit, runtime, score
from . import vote_audit as labels, windows, phase_seal, pairing_seal, admission
from packages.core2 import edits, guarded, lifted

VOTES = "733b15ab6bea49a7ca7237533ffefb3d712c1fdf59975c8e1b3e3d1ad6dc5837"
OFFLINE = "351e10049e801a135b26d535e7537c08ce154f8c3208f889f2b083ad656b4a0a"


def check_sources(c):
    n,lost,restored = c["wasKept"],c["lost"],c["restored"]
    if (not 0<n<=c["voted"] or not 0<=lost<=n or not 0<=restored<=c["voted"]-n
            or n-lost+restored!=c["keptVoted"]):
        raise ValueError("Đối chiếu tập gốc thất bại")
    return dict(prior=n,lost=lost,added=restored,netLoss=lost-restored,net=100*(lost-restored)<=2*n,
                retainedOriginal=100*lost<=2*n)


def verify_set(starts,tags,states,rows,never,expected):
    split,_ = pair_index.periods(rows,starts)
    events = pair_index.event_table(rows,starts,tags,states,split)
    issues = [e for e in events if e[2]=="different" and not e[-1]]
    if pair_index.digest(events)!=expected["allSHA"] or pair_index.digest(issues)!=expected["subsetSHA"]:
        raise ValueError("Đổi cặp, thời điểm hoặc đoạn D11R")
    keys = {(t,tuple(s[:2] for s in pair)) for t,pair,*_ in issues}
    actual = {(t,k) for t,items in enumerate(never) for k in items}
    if len(keys)!=len(issues) or keys!=actual:
        raise ValueError("Sai tập mốc chưa tách")


def ballots(a01,key,inputs,lock,expected,rows,never):
    local,_,_,meta = score.metric.run.inputs(key)
    _,boxes = score.metric.audit.references(key)
    _,truth,_,votes = inputs
    states,_ = pair_index.d11.robustness(local,boxes,votes)
    tags,independent = pair_index.verify_votes(local,boxes,votes,states)
    starts = pair_index.independent_starts(score.read_before(a01/key/"source.jsonl.gz"))
    seal = labels.reconcile(key,starts,truth,votes,tags,states,independent)
    if seal!=lock["votesSHA"] or meta!=inputs[0]:
        raise ValueError("Thay tham chiếu")
    verify_set(starts,tags,states,rows,never,expected)
    return seal


def edges(rows,revision,stats,expected,hz):
    """Gắn chỉ số hàng với tập nguồn tương ứng rồi so từng thay đổi."""
    intervals.immutable(rows,revision)
    cfg = lifted.Config()
    full = guarded.transitions(rows,revision,hz,cfg)
    if full!=expected:
        # JSON biến tuple thành danh sách. So sau chuẩn hóa.
        import json
        if json.loads(json.dumps(full))!=expected:
            raise ValueError("Sai cạnh ghi theo tập nguồn")
    if stats!=edits.delta(rows,revision,hz,cfg):
        raise ValueError("Sai cạnh ghi theo chỉ số")
    for k in ("added","removed"):
        by_index = set()
        ref = revision if k=="added" else rows
        for v in stats[k]:
            a,b = ref[v["left"]][v["i"]],ref[v["right"]][v["j"]]
            if a["id"]!=b["id"]:
                raise ValueError("Hai đầu khác chủ")
            by_index.add((v["left"],v["right"],tuple(sorted(map(tuple,a["sources"]))),
                          tuple(sorted(map(tuple,b["sources"]))),a["id"],v["withinGate"]))
        by_source = {(v["left"],v["right"],tuple(map(tuple,v["sources"][0])),
                      tuple(map(tuple,v["sources"][1])),v["owner"],v["withinGate"]) for v in full[k]}
        if by_source!=by_index or len(by_index)!=len(stats[k]) or len(by_source)!=len(full[k]):
            raise ValueError("Cùng tổng nhưng sai thành phần cạnh")


def validate_chain(folder,name,live,offline,fields,hz):
    proof = runtime.verify(folder/(name+"-moves.json"),fields["decisions"])
    transitions = runtime.verify(folder/(name+"-transitions.json"),fields["transitions"])
    plans = runtime.verify(folder/(name+"-segments.json"),fields["segments"])
    changed = [[dict(p,id=label) for p,label in zip(row,names,strict=True)]
               for row,names in zip(live,proof["intermediate"],strict=True)]
    if proof["prior"]!=edits.delta(live,changed,hz,lifted.Config()):
        raise ValueError("Sai biên bước liên kết")
    # Bước đầu cũng kiểm tập nguồn, không chỉ kiểm đếm.
    edges(live,changed,proof["prior"],guarded.transitions(live,changed,hz,lifted.Config()),hz)
    edges(changed,offline,proof["revision"],transitions,hz)
    guarded.verify_anchors(changed,offline,plans)


class PairedPhases:
    def __init__(self,key,inputs,rows,prediction):
        self.inputs = inputs
        self.key = key
        self.audit = exact_phases.Audit(key,inputs,rows,prediction,verify_xy=True)
        summary,hits,_,_ = score.metric.metric(rows,*inputs)
        gate.require(self.audit.mappings[prediction]==pairing_seal.pin(key,inputs[1],rows,hits),
                     "Đổi cặp ghép đối chứng")
        self.control = windows.tables(rows,inputs[1],hits)
        self.reference = phase_seal.compare(key,rows,inputs,self.control)
        self.audit.check(rows,prediction,self.reference)
        self.metrics = summary["metrics"]

    def check(self,rows,prediction,metrics):
        phase = phase_seal.compare(self.key,rows,self.inputs,self.control)
        phase,proof = self.audit.check(rows,prediction,phase)
        gate.phase_integrity(phase,metrics,self.metrics,self.inputs[0]["fps"])
        gate.control_integrity(phase,self.reference,self.metrics,self.inputs[0]["fps"],proof=proof)
        return dict(common=phase["common"],lostStarts=phase["lostStarts"],newStarts=phase["newStarts"],
                    anyWorse=phase["anyWorse"],assessed=phase["assessed"],sha=proof.intersection,
                    before=phase["controlCommon"][0],after=phase["candidateCommon"][0])


def decide(control, trial, raw, retained, summary):
    if raw!=diff.compare(control,trial) or raw["retain"]!=retained["net"]:
        raise ValueError("Sai phép đo từng đường so với đối chứng")
    gates = dict(raw, retain=retained["retainedOriginal"],
                 otherCommon=summary["after"]["other"]<=summary["before"]["other"],
                 missingCommon=summary["after"]["missing"]<=summary["before"]["missing"],
                 switches=trial["metrics"]["switches"]<=control["metrics"]["switches"],
                 phases=summary["anyWorse"]==0)
    return dict(gates=gates, common=summary, passed=all(gates.values()))


def examine(a01,folder,key,entry,table,prior,expected,verified):
    inputs = score.metric.cohort(key)
    files = entry["files"]
    start = pair_index.independent_starts(score.read_before(a01/key/"source.jsonl.gz"))
    rows,never = diff.old_index(folder/"control_live.json",files["control_live"],start,inputs[-1])
    locked = ballots(a01,key,inputs,verified,expected,rows,never)
    snapshots,phases = {},{}
    for phase in ("live","offline"):
        name = "control_"+phase
        meta = files[name]
        original = expected["controls"][phase]
        if any(meta[k]!=original[k] for k in ("prediction","evidence")):
            raise ValueError("Sai đối chứng "+phase)
        before = runtime.verify(folder/(name+".json"),meta["prediction"])
        phases[phase] = PairedPhases(key,inputs,before,meta["prediction"])
    for mode,m in prior.items():
        retained = check_sources(m["count"]["sources"])
        data = dict(sources=retained)
        current = {}
        for kind in phases:
            name = mode+"_"+kind
            pin = files[name]["prediction"]
            current[kind] = runtime.verify(folder/(name+".json"),pin)
            summary = phases[kind].check(current[kind],pin,table[name]["metrics"])
            data[kind] = decide(table["control_"+kind],table[name],m[kind],retained,summary)
        name = mode+"_offline"
        validate_chain(folder,name,current["live"],current["offline"],files[name],inputs[0]["fps"])
        snapshots[mode] = data
        print(key,mode,retained["lost"],retained["net"],retained["retainedOriginal"],
              data["offline"]["common"]["anyWorse"],flush=True)
    return dict(votes=locked,subset=expected["subsetSHA"],modes=snapshots)


def run(a01,root,out,trial,pin,metric,delta,proof):
    if not trial.isalnum() or not delta.isalnum():
        raise ValueError("Tên lần chạy")
    folder = root/trial
    original = admission.checked(a01,folder,pin)[0]
    spec = score.settings()
    labels_ref = runtime.verify(root/"D13R-report.json",VOTES)
    pairs = runtime.verify(root/"D11R-report.json",ray_audit.INDEX)
    prior = runtime.verify(root/(delta+"-report.json"),proof)
    metrics = runtime.verify(root/(trial+"-score-metrics.json"),metric)
    if (prior["driver"]!=runtime.pin(Path(diff.__file__)) or prior["metric"]!=metric
            or any(r["seal"]!=pin for r in (metrics,prior)) or any(
                r["score"]!=spec for r in (labels_ref,pairs,prior)) or metrics["config"]!=spec):
        raise ValueError("Thay nhãn hoặc nguồn đo")
    controls = {"live":runtime.verify(root/"K01R/seal.json",diff.CONTROL)["index"],
                "offline":runtime.verify(root/"K14R/seal.json",OFFLINE)["index"]}
    result = {}
    for k,item in original["index"].items():
        expected = dict(pairs["results"][k],controls=dict(live=controls["live"][k]["files"]["control"],
                        offline=controls["offline"][k]["files"]["stable"]))
        if set(item["files"])!={m+"_"+p for m in prior["results"][k] for p in controls}:
            raise ValueError("Thiếu nhánh")
        result[k] = examine(a01,folder/k,k,item,metrics["results"][k],prior["results"][k],
                            expected,labels_ref["results"][k])
    if score.settings()!=spec or original!=admission.checked(a01,folder,pin)[0]:
        raise ValueError("Dữ liệu thay đổi")
    print(runtime.write(out,dict(results=result,trial=pin,metric=metric,prior=proof,release=False,
            control=diff.CONTROL,offline=OFFLINE,votes=VOTES,score=spec,driver=runtime.pin(Path(__file__)),
            code={m.__name__:runtime.pin(Path(m.__file__)) for m in
            (gate,diff,exact_phases,windows,phase_seal,pairing_seal,admission,labels,intervals,guarded,edits,pair_index)})))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for k in ("a01","root","out"):
        p.add_argument(k,type=Path)
    for k in ("trial","pin","metric","delta","proof"):
        p.add_argument(k)
    run(**vars(p.parse_args()))
