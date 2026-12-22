"""Luồng K20. Trích đặc trưng gốc một lần, tách trạng thái từng giả thuyết và từng phiên."""
from collections import Counter
from contextlib import ExitStack
from pathlib import Path
from time import perf_counter

from . import legacy, chain, intervals, runtime, stream, evidence
from packages.core2 import affinity, conditional, reassign
from scripts.g04_history_latency import summarize


def modules():
    return {m.__name__:runtime.pin(Path(m.__file__)) for m in
            (chain,intervals,stream,evidence,runtime,affinity,conditional,reassign)}


class Arm:
    def __init__(self,scope,folder,mode,fit,stack):
        if mode not in conditional.MODES:
            raise ValueError("Nhánh lạ")
        self.mode = mode
        self.live = mode+"_live"
        self.offline = mode+"_offline"
        self.elapsed = []
        self.folder = folder
        model = None if mode=="control" else fit[mode]
        if mode in conditional.INTERACTIONS and (type(model) is not conditional.Conditional or model.variant!=mode):
            raise ValueError("Sai cờ bộ hệ số")
        if mode=="past" and type(model) is not affinity.Model:
            raise ValueError("Sai mô hình đối chứng")
        self.engine = reassign.Policy(scope,"control" if mode=="control" else "past",model)
        self.paths = [folder/(self.live+s+".jsonl.gz") for s in ("","-decisions","-exchange")]
        self.writers = [stack.enter_context(legacy.trace.output_trace(p)) for p in self.paths]
        self.stats = Counter()
        self.rows = []

    def step(self,initial,context,options,support,shared):
        if self.mode=="control":
            options = ()
        conditioned = self.mode in conditional.INTERACTIONS
        begin = perf_counter()
        result,ledger = self.engine.step(context if conditioned else initial,options,support)
        row = result.points()
        compute = perf_counter()-begin+shared[0]
        if self.mode!="control":
            compute += shared[1]
        if conditioned:
            compute += shared[2]
        self.elapsed.append(compute*1000.)
        self.rows.append(row)
        self.stats.update(stream.counters(result))
        self.stats.update(observations=len(initial.data),changedXY=0,options=len(options),tests=ledger["tested"],
                          denied=ledger["denied"],exchangeFallback=int(ledger["fallback"]),
                          changedGroups=sum(a.sources!=b.sources for a,b in
                                            zip(initial.groups,result.groups,strict=True)))
        self.stats.update("move_"+z[-1] for z in ledger["proposals"])
        for log,record in zip(self.writers,(result.evidence(),stream.event(result),ledger),strict=True):
            chain.write_line(log,record)

    def finish(self,entry,frames,starts,models,checks):
        live,offline,folder = self.live,self.offline,self.folder
        stats = self.stats
        stats.update(self.engine.manager.lifecycle)
        if (len(self.rows)!=entry["frames"] or stats["changedGroups"]!=2*stats["move_applied"]
                or stats["kept"]!=checks["live"]["counts"]["kept"] or stats["changedXY"]):
            raise ValueError("Thay đổi số khung, phép chiếu hoặc số nguồn")
        for row in self.rows:
            legacy.trace.run.model.check_frame(row)
        pins = list(map(runtime.pin,self.paths))
        current = dict(prediction=runtime.write(folder/(live+".json"),self.rows),evidence=pins[0],counts=stats,
                       audit=dict(decisions=pins[1]),exchange=pins[2])
        time = dict(compute=dict(summarize(self.elapsed),totalMs=sum(self.elapsed)),
                    fpsCompute=1000.*len(self.elapsed)/sum(self.elapsed))
        raw = list(evidence.records(evidence.frozen(self.paths[0],pins[0])))
        joint = [[dict(x=g[0],y=g[1],sources=g[2]) for g in row if g[3]>=0] for row in raw]
        final,log,changes,proof,extra = chain.refine(self.rows,joint,raw,frames,starts,entry["meta"],models)
        intervals.evidence_copy(self.paths[0],folder/(offline+".jsonl.gz"),pins[0])
        revised = dict(prediction=runtime.write(folder/(offline+".json"),final),evidence=pins[0],
                       counts=dict(kept=stats["kept"],changedXY=0,observations=stats["observations"],
                                   changed=sum(len(q["applied"]) for q in log)),
                       segments=runtime.write(folder/(offline+"-segments.json"),log),
                       transitions=runtime.write(folder/(offline+"-transitions.json"),changes),
                       decisions=runtime.write(folder/(offline+"-moves.json"),proof))
        if self.mode=="control":
            chain.check("live",current,checks["live"])
            chain.check("offline",revised,checks["offline"])
        print(folder.name,self.mode,stats["move_applied"],stats["denied"],current["prediction"][:12],
              revised["prediction"][:12],flush=True)
        return {live:current,offline:revised},{live:time,offline:extra}


def replay(folder,scope,cams,geometry,entry,observations,fit,models,checks):
    support = stream.retail_support(*models[:2])
    extractor = affinity.Features(scope,cams,**geometry)
    frames,starts = [],[]
    begin = perf_counter()
    with ExitStack() as stack:
        arms = [Arm(scope,folder,m,fit,stack) for m in conditional.MODES]
        for tick,(frame,_) in enumerate(observations,scope.first_frame):
            t0 = perf_counter()
            original = extractor.step(tick,frame,support)
            t1 = perf_counter()
            choices = tuple(reassign.proposals(original))
            t2 = perf_counter()
            context = conditional.enrich(original)
            cost = t1-t0,t2-t1,perf_counter()-t2
            for arm in arms:
                arm.step(original,context,choices,support,cost)
            frames.append({o.sample.token:o for o in frame})
            starts.append({o.sample.token:o.start-scope.first_frame for o in frame})
    elapsed = perf_counter()-begin
    pairs,timing = {},{}
    for arm in arms:
        files,times = arm.finish(entry,frames,starts,models,checks)
        pairs.update(files)
        timing.update(times)
        arm.rows.clear()
    return pairs,dict(modes=timing,liveBatchWithReadAudit=elapsed,allModesWallSeconds=perf_counter()-begin)
