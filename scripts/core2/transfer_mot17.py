"""EXT-D22. Phát lại hai phiên MOT17 public train, TrackEval pedestrian mặc định."""
import argparse
from math import isclose
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

from . import runtime,transfer_check as qa,transfer_factors as factors,transfer_hota as te

POLICY = qa.REPORT/"EXTERNAL_MECHANISM_PROTOCOL.md"
HISTORY = {"C46":"3651f628aa5812cf6a17c23d3599ae366794663b65d5b5087a15946d078ff1ac",
           "C60":"598eee77375bf80f82858ccdc179c6917a73336c7548cb6a9e7e6d22ce627a2d"}
ARMS = ("prior","duel","K01R","K14R","K19","duel_K19")


def checked(driver,c):
    old = c.load(c.GENERATED/(driver+"-score.json"),HISTORY[driver])
    src,acq,capture,runner = [old[k+"Sha256"] for k in
                              ("sourceManifest","acquisition","prediction","predictor")]
    if driver=="C46":
        impl = c
        data = c.DATA
        source = c.load(c.SOURCE,src)
        artifact,media = c.inventory(source,c.load(data/"acquisition.json",acq),src)
    else:
        from scripts import mot17_c60_score as impl
        data = impl.predictor.BUNDLE
        source,artifact,media = impl.inventory(src,acq)
    qa.check(artifact["sha256"]==old["referenceSha256"] and media==old["mediaManifestSha256"] and
             source["license"]==c.LICENSE and source["partition"]==old["partition"]=="public_train" and
             old["runnerSha256"]==runtime.pin(Path(impl.__file__)) and old["evaluator"]["commit"]==te.REV,
             "Đổi phạm vi MOT17")
    c.read(runtime.ROOT/("scripts/mot17_"+driver.lower()+"_predict.py"),runner)
    payload = c.load(c.GENERATED/(driver+"-predictions.json"),capture,128<<20)
    impl.verify_capture(payload,src,acq,runner,media)
    for path,pin in payload["sourcePins"].items():
        c.read(runtime.ROOT/path,pin)
    arms,count = impl.prediction_rows(payload["frames"],impl.LENGTH)
    qa.check(dict(count)==old["outputs"],"Đổi số hộp lịch sử")
    return old,payload["frames"],arms["active"],data/c.GT


def validate_local(frames,local,links):
    for seq,row,mapping in zip(frames,local,links,strict=True):
        ref = [v for v in seq["observed"] if v["state"]=="ACTIVE"]
        qa.check(len(ref)==len(row)==len(mapping),"Đổi số quan sát ACTIVE")
        for label,p in zip(ref,row,strict=True):
            j = mapping[p[0]][0]
            qa.check(p[0]==str(label["localTrackId"]) and list(p[1:5])==label["bbox"] and
                     label["detectionId"]==seq["detections"][j]["detectionId"] and
                     p[5]==seq["detections"][j]["score"],"Đổi nguồn ByteTrack")


def mot_rows(local,pred,prior):
    """Đổi tên một đối một bằng số nguyên. Giữ ID gốc của local để kiểm băm TrackEval."""
    rows = []
    labels = {}
    for t,(original,changed) in enumerate(zip(local,pred,strict=True),1):
        qa.check(len(changed)==len({v[0] for v in changed}),"Một ID hai lần trong khung")
        for a,b in zip(original,changed,strict=True):
            qa.check(a[1:]==b[1:],"Đổi hộp hoặc điểm")
            gid = labels.setdefault(b[0],int(a[0]) if prior else len(labels)+1)
            qa.check(not prior or gid==int(a[0]),"Thay liên kết local")
            left,top,right,bottom = b[1:5]
            rows.append([t,gid,left+1,top+1,right-left,bottom-top,1,-1,-1,-1])
    qa.check(len(set(labels.values()))==len(labels),"Ánh xạ ID không đơn ánh")
    return rows


def infer(engine,video,frames,active,name):
    raw = [[[*d["bbox"],d["score"]] for d in f["detections"]] for f in frames]
    local,links = engine.local_tracks(raw,30,False)
    validate_local(frames,local,links)
    scope = engine.observations.Scope("MOT17",name,"uncalibrated","image-height-6",(1,),30)
    batch = engine.frames(scope,{1:(local,links)},{1:(video.image_project(1080),None)})
    results,diag,times = engine.run(scope,batch,original_rate=30)
    rows = {a:mot_rows(local,video.restore(local,results[a]),a=="prior") for a in ARMS}
    qa.check(rows["prior"]==active and diag["ticks"]==len(frames) and
             all(len(seq)==len(active)==diag["kept"] for seq in rows.values()),"Lệch đối chứng active")
    return rows,diag,times


def assess(c,evaluator,source,old,rows,out):
    path = c.read(source,old["referenceSha256"],128<<20)
    n = old["framesInclusive"][1]
    ref,counts = c.parse_reference(path,n)
    qa.check(counts==old["reference"],"Khác nhãn MOT17")
    with TemporaryDirectory(prefix="mot17-",dir=out) as private:
        results,stamp = c.mot.evaluate_mot(evaluator,Path(private),old["sequence"],n,ref,rows)
    qa.check(stamp==old["stagedReferenceSha256"] and len(results)==len(rows),"Sai nhãn TrackEval")
    scores = {}
    for item in results:
        arm = item["id"]
        gt = item["referenceObservations"]
        keep = item["retainedPredictedObservations"]
        qa.check(gt==counts["markedPersonRows"]==item["CLR_TP"]+item["CLR_FN"] and
                 keep==item["CLR_TP"]+item["CLR_FP"] and
                 keep+item["suppressedPredictedObservations"]==len(rows[arm]) and
                 item["alpha"]==[j/20 for j in range(1,20)] and
                 isclose(item["MOTA"],1-(item["CLR_FN"]+item["CLR_FP"]+item["IDSW"])/gt,abs_tol=1e-12),
                 "Sai mẫu số TrackEval")
        if arm=="prior":
            qa.check(dict(item,id="active")==old["results"]["active"],"Sai nhánh lịch sử")
        scores[arm] = {k:v for k,v in item.items() if k not in ("alpha","alphaValues","trackerMotSha256","id")}
        print(arm,round(item["IDF1"],6),round(item["HOTA"],6),item["IDSW"],flush=True)
    qa.check(set(scores)==set(rows) and len({r["retainedPredictedObservations"] for r in scores.values()})==1,
             "Đổi số hộp được chấm")
    return scores


def run(root,out):
    qa.check(out.resolve().is_relative_to(root.resolve()) and
             root.resolve().is_relative_to((runtime.ROOT/".cache").resolve()),"Cần cache riêng")
    engine,trace = factors.start(False)
    from . import transfer_video as video
    from scripts import mot17_c60_score as mot, mot17_trackeval_compat as compat
    from scripts.g04_history_latency import peak_bytes
    c,scoring = mot.c,trace.scoring
    out.mkdir(exist_ok=False,parents=True)
    start = perf_counter()

    def config():
        extra = (trace,qa,video,te,factors,c,mot,c.mot,mot.predictor,compat)
        return dict(pipeline=scoring.config(Path(__file__),"MOT17",extra),policy=runtime.pin(POLICY),
                    seed=22012,history=HISTORY,arms=ARMS,trackeval=te.SOURCE,fixture=te.FIXTURE,release=False)

    cfg = config()
    policy = runtime.write(out/"config.json",cfg)
    pins,cache,info,times = {},{},{},{}
    for key in HISTORY:
        old,frames,active,path = checked(key,c)
        rows,detail,times[key] = infer(engine,video,frames,active,old["sequence"])
        cache[key] = rows,old,path
        pins[key] = scoring.pins(rows)
        info[key] = dict(diagnostics=detail,sequence=old["sequence"],outputs=old["outputs"],
                         prediction=old["predictionSha256"],source=old["sourceManifestSha256"])
        print("Đã phát lại",key,detail["kept"],flush=True)
    seal = runtime.write(out/"seal.json",dict(policy=policy,predictions=pins,diagnostics=info,release=False))
    print("Đã khóa",seal,flush=True)
    evaluator = c.engine("smartstore_ext_d22_trackeval")
    scores = {}
    for key,(rows,old,path) in cache.items():
        scoring.verify(rows,pins[key])
        scores[key] = assess(c,evaluator,path,old,rows,out)
        scoring.verify(rows,pins[key])
    qa.check(cfg==config() and seal==runtime.pin(out/"seal.json"),"Đổi mã hoặc niêm phong")
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-start,peakProcessBytes=peak_bytes(),timings=times))
    print(runtime.write(out/"metrics.json",dict(seal=seal,scores=scores,release=False)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    run(**vars(parser.parse_args()))
