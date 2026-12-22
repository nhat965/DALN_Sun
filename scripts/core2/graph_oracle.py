"""O10. Cấm bằng nhãn trong nhánh chẩn đoán tạm, không xuất dự đoán, không đăng ký mô hình."""
import argparse
from itertools import combinations
from pathlib import Path
from tempfile import TemporaryDirectory

from packages.core2 import stages, graph
from . import factorial, stage_run, score, runtime, segment_input as io, gate, source, legacy, stream

METRICS = "6550177edc3a92320c5f1ff723caddc242b4936c177fe29f448e8965609766dd"
MODES = ("control", "within", "repartition")


class ReferenceGraph:
    """So tách bên trong nhóm và giải trên tất cả cạnh quan sát được."""
    def __init__(self, scope, mode, votes):
        if mode not in MODES:
            raise ValueError("Không có nhánh oracle đó")
        self.mode = mode
        self.scope = scope
        self.votes = votes
        self.prior = graph.Graph(scope) if mode=="within" else None
        self.engine = graph.Graph(scope)

    def step(self, t, data):
        if self.mode=="control":
            return self.engine.step(t, data)
        if t!=self.engine.next_frame or not 0<=t-self.scope.first_frame<len(self.votes):
            raise ValueError("Sai thời điểm tham chiếu")
        membership = None
        if self.prior is not None:
            original = self.prior.step(t, data)[0]
            membership = {z:i for i,g in enumerate(original) for z in g.sources}
        labels = self.votes[t-self.scope.first_frame]
        keys = [o.sample.token for o in data if o.sample.xy is not None]
        forbidden = [(p, q) for p, q in combinations(keys, 2) if
                     (membership is not None and membership[p]!=membership[q]) or
                     (p in labels and q in labels and labels[p]!=labels[q])]
        out = self.engine.step(t, data, cannot=forbidden)
        for group in out[0]:
            if (len({labels[z] for z in group.sources if z in labels})>1 or
                    (membership is not None and len({membership[z] for z in group.sources})>1)):
                raise ValueError("Không tôn trọng ràng buộc oracle")
        return out


class Original:
    """Chỉ đổi cạnh, tọa độ giữ nguyên."""
    def __init__(self):
        self.applied = self.frames = 0
        self.pending = None

    def step(self, t, inputs, choices, mode):
        if mode!="control" or self.pending is not None:
            raise ValueError("Thay phương án chiếu")
        self.pending = t, {}
        return inputs

    def record(self, t, source_row, target):
        if self.pending != (t, {}) or source_row!=target:
            raise ValueError("Thay đầu vào hình học")
        self.frames += 1
        self.pending = None


def serialized_pairs(data):
    """Chỉ chuẩn hóa khóa camera như khi ghi JSON. Không làm tròn số đo."""
    result = {}
    for label in ("before", "after"):
        values = data[label]
        cams = values["cameras"]
        if not cams or not all(type(k) is int and k>0 for k in cams):
            raise ValueError("Khóa camera phải là số nguyên trong bộ chấm")
        result[label] = dict(values, cameras={str(k):v for k,v in cams.items()})
    if result.keys()!=data.keys():
        raise ValueError("Thiếu hoặc thừa tầng đánh giá")
    return result


def compare(folder, files, truth, before, control, mode):
    reports = {}
    for name, f in files.items():
        pred = runtime.verify(folder/(name+".json"),f["prediction"])
        trace = folder/(name+".jsonl.gz")
        if runtime.pin(trace)!=f["evidence"]:
            raise ValueError("Đổi bằng chứng")
        result = score.evaluated(pred, truth)[0]
        result["association"] = score.association(before,score.read_before(trace),pred,truth[-1])
        gate.consistent(result)
        result["association"] = serialized_pairs(result["association"])
        ref = control[name]
        a, b = result["association"], ref["association"]
        if (a["before"]["sourceTotal"]!=b["before"]["sourceTotal"] or
                a["after"]["sourceKept"]!=f["counts"]["kept"] or
                any(a[s]["knownTotal"]!=b[s]["knownTotal"] or
                    a[s]["tp"]+a[s]["fn"]!=b[s]["tp"]+b[s]["fn"] for s in ("before","after"))):
            raise ValueError("Sai nguồn hoặc mẫu số")
        if mode=="control" and any(result[k]!=ref[k] for k in ("association","metrics","trajectories","extra")):
            raise ValueError("Không tái lập điểm đối chứng")
        if mode!="control" and any(a[s]["fp"] or a[s]["strictMixed"] for s in ("before","after")):
            raise ValueError("Oracle chưa tách đủ các cặp có chứng cứ")
        reports[name.removeprefix("control_")] = {k:result[k] for k in
                                                  ("metrics","extra","trajectories","association")}
    if reports["live"]["association"]!=reports["offline"]["association"]:
        raise ValueError("Ngoại tuyến thay đổi phân hoạch")
    return reports


def run(a01, root, out):
    score.audit.driver.engine.torch.set_num_threads(1)
    data = factorial.inputs(a01, root)
    records, evidence, checks = data
    settings = score.settings()
    pinned = runtime.verify(root/"K16R-score-metrics.json", METRICS)
    if pinned["config"]!=settings or pinned["seal"]!=factorial.PARENT:
        raise ValueError("Sai phép đo")
    source_proof = score.audit.checked(a01)
    results = {}
    with legacy.protected():
        stamp, cal, *models = legacy.load()
        classifier = stream.retail_support(*models[:2])
    for k, item in records.items():
        scope, cameras = source.profile(k,item,cal,stamp)
        trial = results[k] = {}
        reference = pinned["results"][k]
        truth = score.metric.cohort(k)
        if truth[0]!=item["meta"] or len(truth[-1])!=item["frames"]:
            raise ValueError("Không tương thích recording")
        original = list(score.original(a01,k,source_proof["index"][k]))
        for mode in MODES:
            with legacy.protected(), TemporaryDirectory(prefix="oracle-graph-",dir=root) as tmp:
                folder = Path(tmp)
                engine = stages.Pipeline(scope,stages.ROUTES["control"],classifier,
                                         graph_engine=ReferenceGraph(scope,mode,truth[-1]))
                frames = io.stream(a01, root, k, scope, cameras, records, evidence)
                pair, _, _, _ = stage_run.replay(folder,"control",scope,item,frames,models,Original(),engine)
                if mode=="control":
                    for name, v in pair.items():
                        expected = checks[k]["files"][name]
                        if any(expected[q]!=v[q] for q in v) or set(expected)-set(v)-{"position"}:
                            raise ValueError("Sai dấu vết đối chứng "+name)
                trial[mode] = compare(folder,pair,truth,original,reference,mode)
                stats = trial[mode]["offline"]
                print(k,mode,stats["association"]["after"]["fp"],
                      *(stats["metrics"][j] for j in ("idf1","switches","known_other","known_missing")),flush=True)
    if (data!=factorial.inputs(a01,root) or runtime.pin(root/"K16R-score-metrics.json")!=METRICS or
            settings!=score.settings() or score.audit.checked(a01)!=source_proof):
        raise ValueError("Thay nguồn hoặc bộ chấm")
    print(runtime.write(out,dict(oracle=True,release=False,trace=source.TRACE,baseline=METRICS,
                          score=settings,results=results,driver=runtime.pin(Path(__file__)),
                          config=factorial.config(["control","views"]))))


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for n in ("a01","root","out"):
        cli.add_argument(n,type=Path)
    run(**vars(cli.parse_args()))
