"""K18. Fit tuyến tính trên một recording. Không xuất hộp, mã hay ma trận huấn luyện."""
import argparse
import json
from pathlib import Path
from time import perf_counter

from . import affinity_data as io, runtime, score, source, legacy, stream, edge_model
from packages.core2 import affinity
from scipy.optimize import minimize
from scipy.special import expit

np = score.np


def objective(w,x,y):
    z = x@w
    return (np.logaddexp(0.,z)-y*z).sum()+.5*(w[:-1]@w[:-1]), x.T@(expit(z)-y)+np.r_[w[:-1],0.]


def hessian(w,x,y):
    p = expit(x@w)
    return x.T@((p*(1-p))[:,None]*x)+np.diag(np.r_[np.ones(len(w)-1),0.])


def fit(full,y,tier):
    n = len(affinity.SETS[tier])
    if (full.shape!=(len(y),len(affinity.SETS["past"])) or len(y)<n+1 or
            not np.isfinite(full).all() or set(y)!={0.,1.}):
        raise ValueError("Thiếu đặc trưng hoặc lớp")
    columns = full[:,:n]
    avg, sd = columns.mean(axis=0),columns.std(axis=0)
    sd[sd<1e-6] = 1.
    x = np.c_[(columns-avg)/sd,np.ones(len(y))]
    opt = minimize(objective,np.zeros(n+1),args=(x,y),jac=True,hess=hessian,method="trust-exact",
                   options={"maxiter":300,"gtol":1e-5})
    norm = float(np.linalg.norm(opt.jac))
    if not opt.success or not norm<1e-5:
        raise ArithmeticError(str(opt.message))
    weights = opt.x[:-1]/sd
    model = affinity.Model(tier,tuple(map(float,weights)),float(opt.x[-1]-avg@weights))
    return dict(coef=model.coef,bias=model.bias,steps=int(opt.nit),loss=float(opt.fun),norm=norm)


def run(a01,root,out,train):
    if train not in io.DEV:
        raise ValueError("Không học trên hồi cứu")
    before = perf_counter()
    spec,targets,driver = io.config(),score.settings(),runtime.pin(Path(__file__))
    inputs = io.anchors(a01,root)
    records,geometry,original = inputs
    meta,_,_,labels = score.metric.cohort(train)
    item = records[train]
    if meta!=item["meta"]:
        raise ValueError("Sai tập phiếu")
    control = root/"K01R"/train/"control.jsonl.gz"
    pin = original[train]["files"]["control"]["evidence"]
    if runtime.pin(control)!=pin:
        raise ValueError("Thay nguồn đối chứng")
    x,y,eligible = [],[],0
    with legacy.protected():
        stamp,cal,rig,network,_ = legacy.load()
        scope,cams = source.profile(train,item,cal,stamp)
        support = stream.retail_support(rig,network)
        features = affinity.Features(scope,cams,**geometry)
        data = source.stream(a01,train,item,scope,cams)
        for t,((observed,_),ref,known) in enumerate(zip(data,labels,score.read_before(control),strict=True),
                                                  scope.first_frame):
            row = features.step(t,observed,support)
            if row.evidence()!=known:
                raise ValueError("Thay tập trước hoặc sau support")
            eligible += len(row.features)
            for (a,b),v in sorted(row.features.items()):
                if a in ref and b in ref:
                    x.append(v)
                    y.append(int(ref[a]==ref[b]))
    start = perf_counter()
    full,answers = np.asarray(x,float),np.asarray(y,float)
    models = {name:fit(full,answers,name) for name in affinity.SETS}
    end = perf_counter()
    if (spec!=io.config() or inputs!=io.anchors(a01,root) or runtime.pin(control)!=pin
            or targets!=score.settings() or driver!=runtime.pin(Path(__file__))):
        raise ValueError("Nguồn học bị thay")
    out.mkdir(exist_ok=False)
    runtime.write(out/"timing.json",dict(includingRead=end-before,fit=end-start))
    artifact = dict(train=train,recording=edge_model.recording(train),release=False,spec=spec,trainer=driver,
                    targets=targets,input=item["trace"],eligible=eligible,voted=len(y),same=sum(y),models=models)
    print(train,eligible,len(y),sum(y),[(m,v["steps"],v["norm"]) for m,v in models.items()],
          runtime.digest(json.loads(json.dumps(targets,sort_keys=True))),flush=True)
    print(runtime.write(out/"fit.json",artifact))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for k in ("a01","root","out"):
        p.add_argument(k,type=Path)
    p.add_argument("--train",required=True,choices=io.DEV)
    run(**vars(p.parse_args()))
