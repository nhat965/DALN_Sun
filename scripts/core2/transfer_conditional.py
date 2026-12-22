"""EXT-D3. Kiểm K20 trên hai miền ngoài, không tái học hoặc chọn bộ hệ số."""
import argparse
from collections import Counter
from contextlib import contextmanager
from pathlib import Path
from time import perf_counter
from unittest.mock import patch

from . import runtime, transfer_factors as factors

SPEC = runtime.ROOT/"reports/research/core2_20261222/EXTERNAL_K20_PROTOCOL.md"
FOLDS = {"R0":"retail0-c","R1":"64am-retail_1"}


def models(root,ctx):
    """Giữ chốt cả hai phiên học từ trước, không mượn mã phiên test Retail."""
    result = {}
    if runtime.pin(Path(ctx.__file__).with_name("fit_conditional.py")) != ctx.TRAINER:
        raise ValueError("Mã ước lượng hệ số đã đổi")
    for key,train in FOLDS.items():
        folder,sha = ctx.FOLDERS[train],ctx.FITS[train]
        fit = runtime.verify(root/folder/"fit.json",sha)
        if (fit != runtime.verify(root/(folder+"-repeat")/"fit.json",sha)
                or fit["train"] != train or fit["base"]["train"] != train or fit["release"] is not False
                or fit["config"] != ctx.io.config() or fit["trainer"] != ctx.TRAINER
                or fit["baseFit"] != ctx.parent.FITS[train] or min(fit["support"]) <= 0
                or set(fit["models"]) != set(ctx.model.INTERACTIONS)):
            raise ValueError("Thay hệ số hoặc thiết kế K20")
        m = fit["models"]["joint"]
        result[key] = ctx.model.build("joint",m["coef"],m["bias"])
    return result


@contextmanager
def source(root,part,engine,previous,rays):
    from . import transfer_wild as wild, transfer_video as video
    cameras = {}
    make_planes = wild.planes
    def record(w,matrix):
        cameras[len(cameras)+1] = rays.from_planes(matrix)
        return make_planes(w,matrix)
    with patch.object(wild,"planes",record), factors.source(root,part,engine,previous) as inputs:
        scope = inputs[0]
        if part == "citic":
            cameras = rays.hall(video.rig_hall())
        elif list(engine.wild.CAMS) != ["C"+str(i) for i in scope.cameras]:
            raise ValueError("Không đúng thứ tự camera")
        if set(cameras) != set(scope.cameras):
            raise ValueError("Thiếu rig")
        yield cameras,inputs


def extract(engine,ctx,rays,scope,data,cameras,fit):
    """Chỉ dùng quan sát hiện tại hoặc quá khứ. Mỗi bộ hệ số có chính sách và sổ riêng."""
    from packages.core2 import affinity, reassign
    extractor = affinity.Features(scope,cameras,height=1.7,raster=(640,360),margin=2)
    def support(groups,_):
        return [0.]*len(groups)
    arms = {"control":reassign.Policy(scope,"control",None)}
    arms.update({k:reassign.Policy(scope,"past",model) for k,model in fit.items()})
    rows, history = ({k:[] for k in arms} for _ in range(2))
    info = {k:Counter() for k in arms}
    with patch.object(rays.axes,"axis",rays.axis):
        for t,frame in enumerate(data):
            initial = extractor.step(t,tuple(frame.values()),support)
            choices = tuple(reassign.proposals(initial))
            context = ctx.model.enrich(initial)
            for key,arm in arms.items():
                control = key == "control"
                decision,log = arm.step(initial if control else context,() if control else choices,support)
                points = decision.points()
                moves = sum(c[-1] == "applied" for c in log["proposals"])
                moved = sum(a.sources != b.sources for a,b in zip(initial.groups,decision.groups,strict=True))
                if moved != 2*moves or len(points) != len(initial.groups):
                    raise ValueError("Thay số nhóm hoặc thay ngoài kế hoạch")
                info[key].update(dict(proposals=len(log["proposals"]),applied=moves,movedGroups=moved,
                                      framesChanged=int(moves>0),fallback=int(log["fallback"])))
                rows[key].append(points)
                history[key].append(decision.evidence())
    for pred in rows.values():
        engine.verify_sources(pred,data)
    return rows,history,info


def offline(engine,scope,data,floor,live,history):
    """K14R chuyển miền, chỉ thay nhóm mà mỗi nhánh đã quyết định trong lượt nhân quả."""
    hz = scope.fps
    starts = [{k:o.start for k,o in frame.items()} for frame in data]
    pred, logs = {}, {}
    for key,rows in live.items():
        joint = [[(engine.wild.np.asarray(g[:2]),tuple(map(tuple,g[2]))) for g in row] for row in history[key]]
        peer = engine.wild.model.replay(engine.prior(joint,hz,floor),hz,{},"duel")[0]
        intermediate,final,stats = engine.stable(rows,peer,history[key],data,starts,hz)
        engine.k05.immutable(rows,final)
        if key == "control":
            pred.update(K01R=rows,K07=intermediate,K14R=final)
        else:
            pred[key+"_live"] = rows
            pred[key+"_offline"] = final
        logs[key] = stats
    return pred,logs


def comparisons(rows,truth,hz,inside,trace):
    events,starts = {},{}
    scoring = trace.scoring
    aliases = {p:i for i,p in enumerate(sorted({a["id"] for seq in truth for a in seq}))}
    for key,series in rows.items():
        frames = [[p for p in row if inside(p)] for row in series]
        hits = [scoring.core30_train.matches(row,gt,t) for t,(row,gt) in enumerate(zip(frames,truth,strict=True))]
        events[key] = scoring.events(frames,hits)
        starts[key] = scoring.common_windows(frames,truth,hits,hz)
    compare = {}
    for key in FOLDS:
        for suffix,control in (("_live","K01R"),("_offline","K14R")):
            name = key+suffix
            compare[name] = dict(control=control,pairs=scoring.paired(events[control],events[name],aliases),
                                 windows=scoring.same_start(starts[control],starts[name]))
    return compare


def run(root,out,part):
    engine,trace = factors.start(part=="wild")
    from . import context_replay as ctx,transfer_rays as rays,transfer_video,transfer_integrity,transfer_wild
    from packages.core2 import affinity,axes,reassign,exchange,conditional
    from scripts.g04_history_latency import peak_bytes
    scoring = trace.scoring
    base,subset,parent,original = factors.BASE[part]
    prior = runtime.verify(root/base/"seal.json",parent)
    fit = models(root,ctx)
    out.mkdir(parents=True,exist_ok=False)
    def config():
        extra = (ctx,ctx.io,factors,rays,trace,trace.pairs,trace.pair_index,affinity,axes,reassign,exchange,conditional,
                 transfer_video,transfer_video.capture,transfer_video.real,transfer_video.citic,transfer_video.HALL,
                 transfer_integrity,transfer_wild)
        return dict(pipeline=scoring.config(Path(__file__),part,extra),parent=parent,policy=runtime.pin(SPEC),
                    factors=runtime.pin(factors.PROTOCOL),seed=22012,coefficients=ctx.FITS,variant="joint",release=False)
    cfg = config()
    policy = runtime.write(out/"config.json",cfg)
    clock = perf_counter()
    with source(root,part,engine,prior,rays) as (cameras,inputs):
        scope,streams,proj,floor,labels,audit = inputs
        data = [{o.sample.token:o for o in row} for row in engine.frames(scope,streams,proj)]
        checks = rays.verify(cameras,proj,data)
        print("Đã kiểm lại giao tia",sum(z["pairs"] for z in checks.values()),flush=True)
        start = perf_counter()
        live,history,stats = extract(engine,ctx,rays,scope,data,cameras,fit)
        elapsed = perf_counter()-start
        rows,adjust = offline(engine,scope,data,floor,live,history)
        grouped = [engine.fusion.group(z) for z in engine.observed(data)]
        rows["duel"] = engine.wild.model.replay(engine.prior(grouped,scope.fps,floor),scope.fps,{},"duel")[0]
        pins = scoring.pins(rows)
        for key in ("duel","K01R","K07","K14R"):
            if pins[key] != prior["predictions"][subset][key]:
                raise ValueError("Đổi đối chứng "+key)
        seal = runtime.write(out/"seal.json",dict(policy=policy,predictions=pins,rays=checks,
                                                  stats=stats,offline=adjust,release=False))
        print("Đã khóa",seal,stats,flush=True)
        inside,truth,views = labels()
        scoring.verify(rows,pins)
        scores = scoring.floor(rows,truth,scope.fps,inside=inside)
        baseline = runtime.verify(root/base/"metrics.json",original)
        if baseline["seal"] != parent or any(scores[k] != baseline["scores"][subset][k]
                                             for k in ("duel","K01R","K07","K14R")):
            raise ValueError("Khác điểm của các nhánh không can thiệp")
        delta = comparisons(rows,truth,scope.fps,inside,trace)
        votes = None if views is None else {
            key:trace.ballot_audit(rows["K01R"],rows[key+"_live"],streams,views,data) for key in FOLDS}
        for k,s in scores.items():
            print(k,round(s["idf1"],6),s["switches"],s["fp"],s["fn"],flush=True)
        scoring.verify(rows,pins)
    if cfg != config() or seal != runtime.pin(out/"seal.json") or models(root,ctx) != fit:
        raise ValueError("Đổi điều kiện chạy")
    runtime.write(out/"timing.json",dict(peakProcessBytes=peak_bytes(),seconds=perf_counter()-clock,
                                        liveArmsSeconds=elapsed,audit=audit))
    print(runtime.write(out/"metrics.json",dict(seal=seal,scores=scores,comparisons=delta,
                                               ballots=votes,release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("part",choices=tuple(factors.BASE))
    run(**vars(p.parse_args()))
