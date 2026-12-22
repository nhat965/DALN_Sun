"""K20. Nghiệm logistic với cờ phân nhóm và tương tác, chỉ học trên một recording."""
import argparse
import hashlib
import json
from pathlib import Path
from time import perf_counter

from . import affinity_data, fit_affinity as old, conditional_data as io, legacy, runtime, score, stream, source
from packages.core2 import affinity, conditional as model

np = old.np


def fit(matrix,y,tier):
    n = len(model.features(tier))
    if (matrix.shape!=(len(y),n) or len(y)<n+1 or not np.isfinite(matrix).all() or set(y)!={0.,1.}
            or set(matrix[:,len(model.BASE)])!={0.,1.}):
        raise ValueError("Thiếu đặc trưng, sai cờ hoặc lớp")
    avg,sd = matrix.mean(axis=0),matrix.std(axis=0)
    sd[sd<1e-6] = 1.
    x = np.c_[(matrix-avg)/sd,np.ones(len(y))]
    opt = old.minimize(old.objective,np.zeros(n+1),args=(x,y),jac=True,hess=old.hessian,method="trust-exact",
                       options={"maxiter":300,"gtol":1e-5})
    norm = float(np.linalg.norm(opt.jac))
    if not opt.success or not norm<1e-5:
        raise ArithmeticError(str(opt.message))
    w = opt.x[:-1]/sd
    bias = float(opt.x[-1]-avg@w)
    coef = tuple(map(float,w))
    model.build(tier,coef,bias)
    return dict(coef=coef,bias=bias,steps=int(opt.nit),loss=float(opt.fun),norm=norm)


def collect(a01,root,train,context):
    records,geometry,original = context
    meta,_,_,labels = score.metric.cohort(train)
    item = records[train]
    control = root/"K01R"/train/"control.jsonl.gz"
    pin = original[train]["files"]["control"]["evidence"]
    if meta!=item["meta"] or runtime.pin(control)!=pin:
        raise ValueError("Sai phiếu hoặc nguồn")
    x,y,inside,eligible = [],[],[],0
    with legacy.protected():
        stamp,cal,rig,network,_ = legacy.load()
        scope,cams = source.profile(train,item,cal,stamp)
        support = stream.retail_support(rig,network)
        features = affinity.Features(scope,cams,**geometry)
        data = source.stream(a01,train,item,scope,cams)
        for t,((frame,_),ref,known) in enumerate(zip(data,labels,score.read_before(control),strict=True),
                                                scope.first_frame):
            initial = features.step(t,frame,support)
            if initial.evidence()!=known:
                raise ValueError("Vị trí, phân hoạch hoặc nguồn thay đổi")
            flags = model.flags(initial)
            eligible += len(flags)
            for (a,b),v in sorted(initial.features.items()):
                if a in ref and b in ref:
                    x.append(v)
                    y.append(int(ref[a]==ref[b]))
                    inside.append(flags[a,b])
    if pin!=runtime.pin(control):
        raise ValueError("Đổi đối chứng")
    return x,y,inside,eligible


def run(a01,root,out,train):
    if train not in affinity_data.DEV or out.exists():
        raise ValueError("Nguồn ngoài hai phiên phát triển hoặc đã có kết quả")
    start = perf_counter()
    base = io.prior
    def settings():
        if runtime.pin(Path(old.__file__))!=base.TRAINER:
            raise ValueError("Đổi phương pháp học gốc")
        return io.config(),score.settings(),runtime.pin(Path(__file__))
    spec,targets,driver = settings()
    prior = runtime.verify(root/base.FOLDERS[train]/"fit.json",base.FITS[train])
    if (prior["targets"]!=targets or prior["spec"]!=spec["baseline"] or prior["train"]!=train
            or prior["trainer"]!=base.TRAINER or prior["release"] is not False):
        raise ValueError("Đối chứng không đúng recording")
    context = affinity_data.anchors(a01,root)
    x,y,inside,eligible = collect(a01,root,train,context)
    if (eligible,len(y),sum(y))!=(prior["eligible"],prior["voted"],prior["same"]):
        raise ValueError("Mẫu khác K18")
    begin = perf_counter()
    full,targets_y = np.asarray(x,float),np.asarray(y,float)
    if json.loads(json.dumps(old.fit(full,targets_y,"past")))!=prior["models"]["past"]:
        raise ValueError("Không tái lập hệ số K18")
    proof = hashlib.sha256()
    proof.update(np.asarray(targets_y,dtype="<f8").tobytes())
    models = {}
    for tier in model.INTERACTIONS:
        columns = [model.design(a,z,tier) for a,z in zip(x,inside,strict=True)]
        matrix = np.asarray(columns,dtype="<f8")
        proof.update(matrix.tobytes())
        models[tier] = fit(matrix,targets_y,tier)
    end = perf_counter()
    if settings()!=(spec,targets,driver) or context!=affinity_data.anchors(a01,root):
        raise ValueError("Thay mã hoặc nguồn")
    report = dict(train=train,base=prior,baseFit=base.FITS[train],matrix=proof.hexdigest(),trainer=driver,
                  release=False,config=spec,models=models,support=[len(y)-sum(inside),sum(inside)])
    out.mkdir(exist_ok=False)
    runtime.write(out/"timing.json",dict(includingRead=end-start,fit=end-begin))
    print(train,report["support"],[(k,v["steps"],v["norm"]) for k,v in models.items()])
    print(runtime.write(out/"fit.json",report))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("a01","root","out"):
        p.add_argument(name,type=Path)
    p.add_argument("--train",required=True,choices=affinity_data.DEV)
    run(**vars(p.parse_args()))
