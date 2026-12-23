"""EXT-D5. Dự đoán trong RAM, so băm trước khi chấm bằng hộp WILDTRACK."""
import argparse
from pathlib import Path
from time import perf_counter

from . import runtime, transfer_factors as factors, transfer_conditional as conditional

POLICY = runtime.ROOT/"reports/research/core2_20261222/EXTERNAL_MULTIVIEW_PROTOCOL.md"
D1 = "b390303704f9b2cf1cb08693cb36a4bc274b919c56c0d81a9a6a375569810c7e"
D3 = "bfc715c385a218afb7ae1967bb77ad706977baa7e5e5d7dcd6b483181ba4703b"


def run(root,out):
    engine,trace = factors.start(True)
    from . import transfer_boxes as measure,transfer_rays as rays,context_replay as ctx
    from . import transfer_wild,transfer_integrity,transfer_video,transfer_check
    from packages.core2 import affinity,axes,reassign,exchange
    from scripts.g04_history_latency import peak_bytes
    scoring = trace.scoring
    base,subset,parent,_ = factors.BASE["wild"]
    prior = runtime.verify(root/base/"seal.json",parent)
    previous = runtime.verify(root/"EXT-D3Wa/seal.json","70cbb125cee89a5f60dd18f81884f8d2fc87c8066fcc8cb4840c385e30c2f8c6")
    fit = conditional.models(root,ctx)
    out.mkdir(parents=True,exist_ok=False)
    def config():
        extra = (ctx,ctx.io,ctx.model,factors,conditional,rays,trace,trace.pairs,trace.pair_index,
                 affinity,axes,reassign,exchange,measure,transfer_check,transfer_video,transfer_integrity,transfer_wild)
        return dict(pipeline=scoring.config(Path(__file__),"wild",extra),parent=parent,policy=runtime.pin(POLICY),
                    coefficients=ctx.FITS,variant="joint",seed=22012,iou=.5,release=False)
    cfg = config()
    pin = runtime.write(out/"config.json",cfg)
    begin = perf_counter()
    with conditional.source(root,"wild",engine,prior,rays) as (cameras,inputs):
        scope,streams,proj,floor,labels,audit = inputs
        data = [{o.sample.token:o for o in row} for row in engine.frames(scope,streams,proj)]
        if {str(c):v for c,v in rays.verify(cameras,proj,data).items()}!=previous["rays"]:
            raise ValueError("Sai giao tia")
        rows,info,_ = engine.run(scope,[tuple(f.values()) for f in data],floor=floor)
        scoring.verify(rows,prior["predictions"][subset])
        live,history,stats = conditional.extract(engine,ctx,rays,scope,data,cameras,fit)
        extras,_ = conditional.offline(engine,scope,data,floor,live,history)
        scoring.verify(dict(extras,duel=rows["duel"]),previous["predictions"])
        if stats != previous["stats"]:
            raise ValueError("Lệch các lần sửa K20")
        rows.update(extras)
        projected = [{k for k,o in f.items() if o.sample.xy is not None} for f in data]
        kept = sum(map(len,projected))
        if kept != info["kept"] or kept != prior["diagnostics"][subset]["kept"]:
            raise ValueError("Thay đổi tập nguồn chiếu")
        detector = runtime.digest({c:local for c,(local,_) in streams.items()})
        pins = scoring.pins(rows)
        seal = runtime.write(out/"seal.json",dict(policy=pin,predictions=pins,local=detector,kept=kept,release=False))
        print("Đã niêm phong",seal,flush=True)
        _,truth,views = labels()
        refs = [trace.camera_boxes(v,streams) for v in views]
        if (len(refs)!=400 or any(set(r[c])-set(p["id"] for p in gt) for r,gt in zip(refs,truth,strict=True)
                                  for c in streams)):
            raise ValueError("Lệch nhãn sàn và góc")
        scores = measure.measure(rows,streams,refs,projected)
        if scores["duel"]["observed"] != kept or scores["duel"]["reference"] != 42721:
            raise ValueError("Mẫu số khác bản kiểm kê WILDTRACK")
        checks = measure.cross_check(rows,streams,refs,data)
        d1 = runtime.verify(root/"EXT-D1Wa/metrics.json",D1)["ballots"]
        d3 = runtime.verify(root/"EXT-D3Wa/metrics.json",D3)["ballots"]
        for kind,items in checks.items():
            for arm,counts in items.items():
                if arm in ("duel","K01R"):
                    reference = d1[kind]["legacy" if arm=="duel" else "graph"]
                else:
                    reference = d3[arm[:2]][kind]["graph"]
                if any(counts[k]!=reference[k] for k in ("tp","fp","fn","knownKept")):
                    raise ValueError("Khác số cặp nguồn")
        scoring.verify(rows,pins)
        if runtime.digest({c:local for c,(local,_) in streams.items()}) != detector:
            raise ValueError("Hộp bị thay đổi")
    if runtime.pin(out/"seal.json") != seal or cfg != config() or fit != conditional.models(root,ctx):
        raise ValueError("Thay đổi mã, hệ số hoặc dự đoán")
    runtime.write(out/"timing.json",dict(peakProcessBytes=peak_bytes(),seconds=perf_counter()-begin,
                                        audit=audit,peakGPU=engine.wild.torch.cuda.max_memory_allocated()))
    print(runtime.write(out/"metrics.json",dict(seal=seal,scores=scores,pairs=checks,release=False)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    run(**vars(parser.parse_args()))
