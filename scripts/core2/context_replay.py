"""K20. Phát lại nhiều nhánh độc lập, kiểm nguyên hai đối chứng trước khi chấm."""
import argparse
from pathlib import Path

from . import conditional_data as io, context_stream as engine, exchange_replay as parent
from . import exchange_checks, chain, legacy, runtime, source, edge_model, gate
from packages.core2 import conditional as model
from scripts.g04_history_latency import peak_bytes

PARENT = "85096bacb8bf9f072db67fa11cb6a0a24d8229b8a0b2215293cb1f23c4e1f5b0"
TRAINER = "8e4d11178a2ac1845a3f3f46ee4b71858e3714266393cb69c2623f96af19ce57"
FOLDERS = {"retail0-c":"K20c-fit-A","64am-retail_1":"K20c-fit-B"}
FITS = {"retail0-c":"33af08a7fc258d63886c0f394aeecd650a1bf635300339539b86839104a07bfb",
        "64am-retail_1":"2992aa806bf55f2da0d1719de9a249e63b24f237cbb643c107450cf9b7b0a647"}


def config():
    base = parent.config()
    modes = {m+"_"+side:dict(base["modes"]["past_"+side],correction=m)
             for m in model.MODES for side in ("live","offline")}
    return dict(base,modes=modes,change="conditional-group-v1",baseline=PARENT,
                driver=runtime.pin(Path(__file__)),parentDriver=base["driver"],context=io.config(),
                fitConditional=FITS,conditionalTrainer=TRAINER,online=runtime.pin(Path(engine.__file__)),
                modules=engine.modules(),timingScope="shared_feature_time_once_per_arm_without_io")


def inputs(a01,root):
    entries,geometry,controls,previous = parent.inputs(a01,root)
    original = runtime.verify(root/"K18/seal.json",PARENT)
    if (original["config"]!=parent.config() or original["index"].keys()!=entries.keys() or
            runtime.pin(Path(__file__).with_name("fit_conditional.py"))!=TRAINER):
        raise ValueError("Sai bản gốc hoặc bộ học")
    fits = {}
    for key,entry in entries.items():
        train = edge_model.fold(key)
        prior = original["index"][key]
        if (prior["input"]!=entry["trace"] or prior["meta"]!=entry["meta"] or prior["fit"]!=parent.FITS[train]):
            raise ValueError("Khác phiên hoặc hệ số gốc")
        path = FOLDERS[train]
        first = runtime.verify(root/path/"fit.json",FITS[train])
        if first!=runtime.verify(root/(path+"-repeat")/"fit.json",FITS[train]):
            raise ValueError("Hệ số không lặp lại")
        fits[key] = io.load_fit(first,key,entries,TRAINER)
        if fits[key]["past"]!=previous[key]["past"]:
            raise ValueError("Khác mô hình past")
    return entries,geometry,controls,original["index"],fits


def compare(files,prior):
    for mode in ("control","past"):
        for suffix in ("_live","_offline"):
            k = mode+suffix
            if files[k]!=prior[k]:
                raise ValueError("Khác dự đoán, thống kê hoặc bằng chứng K18 "+k)


def check(a01,root,folder,trial):
    if (trial["config"]!=config() or trial["index"].keys()!=gate.REFERENCES.keys() or
            runtime.pin(folder/"timing.json")!=trial["timing"]):
        raise ValueError("Chưa đủ phiên, thiết kế hoặc thời gian")
    entries,_,controls,prior,_ = inputs(a01,root)
    for key,item in trial["index"].items():
        if (item["files"].keys()!=trial["config"]["modes"].keys() or item["meta"]!=entries[key]["meta"]
                or item["input"]!=entries[key]["trace"] or item["fit"]!=FITS[edge_model.fold(key)]):
            raise ValueError("Đổi gốc hoặc đổi nhánh")
        compare(item["files"],prior[key]["files"])
        exchange_checks.check_files(folder/key,item["files"],controls[key])


def run(a01,out,root):
    spec = config()
    context = inputs(a01,root)
    entries,geometry,controls,prior,fits = context
    out.mkdir(exist_ok=False)
    index,timing = {},{}
    with legacy.protected():
        stamp,cal,*models = legacy.load()
        for key,entry in entries.items():
            scope,cams = source.profile(key,entry,cal,stamp)
            dest = out/key
            dest.mkdir()
            stream = source.stream(a01,key,entry,scope,cams)
            results,elapsed = engine.replay(dest,scope,cams,geometry,entry,stream,fits[key],models,controls[key])
            compare(results,prior[key]["files"])
            timing[key] = elapsed
            index[key] = dict(input=entry["trace"],meta=entry["meta"],files=results,fit=FITS[edge_model.fold(key)])
    if spec!=config() or context!=inputs(a01,root):
        raise ValueError("Thay đổi nguồn trong khi phát lại")
    durations = runtime.write(out/"timing.json",dict(results=timing,peakBytes=peak_bytes()))
    trial = dict(config=spec,index=index,timing=durations)
    check(a01,root,out,trial)
    print(runtime.write(out/"seal.json",trial))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for key in ("a01","out","root"):
        p.add_argument(key,type=Path)
    run(**vars(p.parse_args()))
