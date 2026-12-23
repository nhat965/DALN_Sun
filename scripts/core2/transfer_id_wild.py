"""EXT-D26W. Phân rã Spatial IDF1 theo các mốc tham chiếu WILDTRACK."""
import argparse
from pathlib import Path
from time import perf_counter
from . import runtime,transfer_check as qa,transfer_factors as factors,transfer_id_loss as loss


def run(root,out):
    engine,trace = factors.start(True)
    from . import transfer_video,transfer_wild,transfer_integrity
    from scripts.g04_history_latency import peak_bytes
    base,part,pin,old = factors.BASE["wild"]
    source = runtime.verify(root/base/"seal.json",pin)
    previous = runtime.verify(root/base/"metrics.json",old)
    qa.check(previous["seal"]==pin,"Sai X03")

    def config():
        libs = (qa,trace,factors,loss,transfer_video,transfer_wild,transfer_integrity)
        return dict(pipeline=trace.scoring.config(Path(__file__),"wild",libs),parent=pin,
                    policy=runtime.pin(loss.POLICY),seed=22012,scores=old,arms=loss.ARMS,release=False)

    out.mkdir(exist_ok=False,parents=True)
    cfg = config()
    stamp = runtime.write(out/"config.json",cfg)
    begin = perf_counter()
    with factors.source(root,"wild",engine,source) as (scope,streams,proj,floor,labels,audit):
        rows,info,_ = engine.run(scope,engine.frames(scope,streams,proj),floor=floor)
        trace.scoring.verify(rows,source["predictions"][part])
        qa.check(info==source["diagnostics"][part],"Đổi quan sát X03")
        seal = runtime.write(out/"seal.json",dict(policy=stamp,predictions=source["predictions"][part],
                             diagnostics=info,release=False))
        print("Đã khóa",seal,flush=True)
        inside,truth,_ = labels()
        stats = loss.floor(trace.scoring,rows,truth,inside,previous["scores"][part])
        trace.scoring.verify(rows,source["predictions"][part])
    qa.check(cfg==config() and runtime.pin(out/"seal.json")==seal,"Đổi mã")
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-begin,peakProcessBytes=peak_bytes(),
                  peakGPU=engine.wild.torch.cuda.max_memory_allocated(),audit=audit))
    print(runtime.write(out/"metrics.json",dict(seal=seal,sessions={"WILDTRACK":stats},release=False)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    run(**vars(parser.parse_args()))
