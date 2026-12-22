"""K16. Học vị trí tương đối bằng phần dư hai chiều trên một recording."""
import argparse
from pathlib import Path
from time import perf_counter

from . import segment_input as io, runtime, score
from packages.core2 import segment
from scipy.optimize import minimize

np = score.np


def objective(beta,x,d,y,scale,l2):
    w = x@beta
    error = d*w[:,None]-y
    h = np.sqrt(1.+np.sum(error*error,axis=1)/(scale*scale))
    regularization = np.r_[beta[:-1],0.]
    cost = scale*scale*(h-1.).sum()+.5*l2*regularization@regularization
    grad = x.T@(np.sum(d*error,axis=1)/h)+l2*regularization
    return cost,grad


def curvature(beta,x,d,y,scale,l2):
    residual = d*(x@beta)[:,None]-y
    h = np.sqrt(1.+np.sum(residual*residual,axis=1)/scale**2)
    weights = np.sum(d*d,axis=1)/h - np.sum(d*residual,axis=1)**2/(scale**2*h**3)
    return x.T@(x*weights[:,None])+np.diag(np.r_[np.full(len(beta)-1,l2),0.])


def fit(samples,mode,scale,l2):
    n = len(segment.SETS[mode])
    a = np.asarray(samples,dtype=float)
    if (len(a)<n+1 or a.shape!=(len(a),len(segment.SETS["history"])+4)
            or not np.isfinite(a).all() or not scale>0 or not l2>0):
        raise ValueError("Mẫu học thiếu hoặc lỗi")
    data,d,y = a[:,:n],a[:,-4:-2],a[:,-2:]
    mu,sd = data.mean(axis=0),data.std(axis=0)
    sd[sd<1e-6] = 1.
    x = np.c_[(data-mu)/sd,np.ones(len(data))]
    opt = minimize(objective,np.zeros(n+1),args=(x,d,y,scale,l2),jac=True,method="trust-exact",
                   hess=curvature,options={"maxiter":500,"gtol":1e-5})
    norm = float(np.linalg.norm(opt.jac))
    if not opt.success or not norm<1e-5:
        raise ArithmeticError(str(opt.message))
    weights = opt.x[:-1]/sd
    m = segment.Model(mode,float(opt.x[-1]-mu@weights),tuple(map(float,weights)))
    return dict(coef=m.coef,bias=m.bias,steps=int(opt.nit),cost=float(opt.fun),norm=norm)


def run(a01,out,root,train):
    if train not in {io.edge_model.fold(k) for k in io.source.RECORDS}:
        raise ValueError("Phiên không dùng cho huấn luyện")
    spec,targets = io.config(),score.settings()
    index,info = io.read(a01,root)
    start = perf_counter()
    meta,truth,_,tags = score.metric.cohort(train)
    if meta!=index[train]["meta"]:
        raise ValueError("Khác phiên")
    _,pins,cal = io.legacy.engine.m.read_source()
    scope,cams = io.source.profile(train,index[train],cal,pins["calibration"].sha256)
    engine = segment.Extract(scope,cams,spec["radius"])
    rows,n = [],0
    with io.legacy.protected():
        entries = io.stream(a01,root,train,scope,cams,index,info)
        for i,((obs,options),ref,votes) in enumerate(zip(entries,truth,tags,strict=True)):
            phi = engine.step(i+scope.first_frame,obs,options,"history")
            n += len(phi)
            locations = {p["id"]:(p["x"],p["y"]) for p in ref}
            for o,q in zip(obs,options,strict=True):
                token = o.sample.token
                if token not in phi or token not in votes:
                    continue
                x,y = locations[votes[token]]
                a,b = q.adjusted
                rows.append((*phi[token],q.visible[0]-a,q.visible[1]-b,x-a,y-b))
    before = perf_counter()
    models = {key:fit(rows,key,spec["scale"],spec["l2"]) for key in segment.SETS}
    stop = perf_counter()
    if (io.read(a01,root)!=(index,info) or spec!=io.config() or targets!=score.settings()):
        raise ValueError("Thay nguồn")
    out.mkdir(exist_ok=False)
    runtime.write(out/"timing.json",dict(read=before-start,fit=stop-before))
    print(train,n,len(rows),"fit",round(stop-before,3),flush=True)
    print(runtime.write(out/"fit.json",dict(config=spec,release=False,train=train,recording=io.edge_model.recording(train),
                 input=index[train]["trace"],targets="D16-reconstructed",voted=len(rows),eligible=n,models=models,
                 dependencies=targets,trainer=runtime.pin(Path(__file__)))))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for k in ("a01","out","root"):
        p.add_argument(k,type=Path)
    p.add_argument("train",choices=("retail0-c","64am-retail_1"))
    run(**vars(p.parse_args()))
