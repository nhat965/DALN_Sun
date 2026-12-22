"""A02 · Chấm nguồn sau niêm phong, giữ tách biệt các phiên."""
import argparse
from pathlib import Path
import sys

if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import phase2_metrics as metric,phase2_trace as driver
from scripts.simulation.market_ai_release import require,sha

PIN="52db851d5d2ed1e44c4e75c727345082c489564c63436c2ef875d245d2cdbf07"
T50="b6567c995901f5edabc093de3e7b65ebbe4969960b527b6fe5fdb4d3b512d16d"
BASE="689f5bfc84c2baf073e94e2b0f87464f67897fefccbc628d8e23c64d9195f670"
SCORE="479df8764897480a93fc19180d55edfe8278cc44e04d5896c6162a1ed2f9c2b0"
read=driver.source.read


def checked(folder):
    seal=read(folder/"seal.json",PIN)
    require(seal["config"]==driver.config() and tuple(seal["index"])==driver.KEYS,"Sai mã A01")
    for key,v in seal["index"].items():
        for path,field in (("source.jsonl.gz","trace"),("duel.json","duel"),("events.json","events")):
            require(sha(folder/key/path)==v[field],"Sai dữ liệu nguồn")
    return seal


def verify(summary,reference):
    for k in metric.DISPLAY:
        if k in reference:
            require(abs(summary[k]-reference[k])<1e-10,"Sai đối chứng "+k)


def old_rows(previous,key):
    index=read(previous/"T50"/"seal.json",T50)["index"][key]
    metrics=read(previous/"T50"/"metrics.json",SCORE)
    require(metrics["seal"]==T50,"Lệch T50")
    for name in ("id5_gap","covered"):
        yield name,read(previous/"T50"/key/(name+".json"),index["files"][name]),metrics["results"][key][name]


def execute(root,previous,out):
    driver.engine.torch.set_num_threads(1)
    folder=root/"A01"
    deps=metric.dependencies()
    original=read(root/"A00"/"baseline.json",BASE)
    first=checked(folder)
    output={}
    for key,entry in first["index"].items():
        rows=read(folder/key/"duel.json",entry["duel"])
        inputs=metric.cohort(key)
        require(inputs[0]==entry["meta"],"Sai phiên chấm")
        control=metric.metric(rows,*inputs)
        result=dict(duel=control[0])
        if key in original["results"]:
            verify(control[0]["metrics"],original["results"][key]["duel"])
            for name,frames,expected in old_rows(previous,key):
                v=metric.metric(frames,*inputs)
                verify(v[0]["metrics"],expected)
                result[name]=dict(v[0],vsDuel=metric.contrast(control,v))
                if name=="id5_gap":
                    gap=v
                else:
                    result[name]["vsGap"]=metric.contrast(gap,v)
        if key=="retail0-c":
            spec=driver.source.CORE
            core=read(driver.source.GEN/spec["id"]/"predictions.json",spec["prediction"])
            result["core"]=metric.metric(core["frames"],*metric.cohort("retail0-a"))[0]
            verify(result["core"]["metrics"],original["core"])
        diag=metric.diagnosis(folder,key,entry,inputs[1],inputs[3],rows,control)
        output[key]=dict(arms=result,diagnosis=diag)
        print(key,dict(diag["stages"]),flush=True)
    require(first==checked(folder) and deps==metric.dependencies(),"Đổi đầu vào")
    print(driver.run.publish(out,dict(trace=PIN,baseline=BASE,t50=T50,release=False,
                        dependencies=deps,score=sha(Path(metric.__file__)),driver=sha(Path(__file__)),results=output)))


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    for field in ("root","previous","out"):
        parser.add_argument(field,type=Path)
    args=parser.parse_args()
    if args.out.exists():
        parser.error("Đã có đầu ra")
    execute(args.root,args.previous,args.out)
