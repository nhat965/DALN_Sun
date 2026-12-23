"""EXT-D16. MOT20-03 công khai, 500 mốc. Chỉ đánh giá nghiên cứu nội bộ."""
import argparse
from pathlib import Path
from time import perf_counter
from unittest.mock import patch

from . import runtime, transfer_check as qa, transfer_factors as factors, transfer_hota as te

POLICY = qa.REPORT/"EXTERNAL_STRESS_PROTOCOL.md"
ABCD = runtime.ROOT/"reports/generated/abcd"
MANIFEST = "fdc34b1ba26f13b7e5b581871247e50ab34f4bcd873b1a39c3f3304dd5ccd14e"
HISTORIC = "d65595070104228984928b9a97a6f21fc58f08d013be64bd1dd9a7aa7ffb97de"
LOCAL = "3351d09881f49a99dac62a6ebe89ad407f538525d40c1be73dfadfb0e3a2be91"
SCORES = "07893d2c3c060733c0acc53c4d15d472903c860701598270dd6649e614884219"
ARMS = ("prior","duel","K01R","K14R","K19","duel_K19")


def population(scorer, refs, frames):
    """Cố định một mặt nạ BOX-T theo thứ tự hộp cục bộ cho mọi nhánh."""
    kept, hits, people = [], [], set()
    for t,frame in enumerate(frames,1):
        ids, gt, ignore = scorer._split(refs[t])
        boxes = scorer._clip([p[1:5] for p in frame])
        tp, retain = scorer._retained(gt,ignore,boxes)
        linked = {j:ids[i] for i,j in scorer.t.fit.tr.match(gt,boxes)}
        qa.check(len(linked) == len(set(linked.values())) == tp and linked.keys() <= set(retain),
                 "Bỏ hộp đã khớp hoặc lặp đích")
        iou = scorer.ap._iou(gt,boxes[retain])
        qa.check(scorer.np.allclose(iou,te.overlap(gt,boxes[retain]),atol=1e-12,rtol=0),
                 "Khác phép tính IoU")
        kept.append((ids,retain,iou))
        hits.append(linked)
        people.update(ids)
    qa.check(len(refs)==len(frames) and people, "Thiếu nhãn")
    return kept,hits,{p:i for i,p in enumerate(sorted(people))}


def comparisons(series, reference, mask):
    """Có thể đổi tên mã, cấm thay tọa độ, điểm, thứ tự hoặc hiển thị hai lần cùng mã."""
    frames = []
    for row, baseline, (gt,keep,overlap) in zip(series,reference,mask,strict=True):
        qa.check(len({r[0] for r in row}) == len(row) and
                 [r[1:] for r in row] == [r[1:] for r in baseline], "Khác hộp cục bộ hoặc trùng ID")
        frames.append((gt,[row[j][0] for j in keep],overlap))
    return frames


def history(cap, local):
    detector = runtime.verify(ABCD/"mot-one-y.seal",HISTORIC)
    previous = runtime.verify(ABCD/"mot-one-y.json",detector["sha"])
    old = runtime.verify(ABCD/"mot-C.seal",LOCAL)
    tracks = runtime.verify(ABCD/"mot-C.json",old["sha"])
    qa.check(detector == dict(previous["stamp"],sha=detector["sha"]) and
             detector["model"] == cap.y.PIN == runtime.pin(ABCD/"yolov9c.pt") and
             detector["source"] == MANIFEST and detector["frames"] == 500 and
             detector["code"] == runtime.pin(Path(cap.__file__)) and
             detector["engine"] == runtime.pin(Path(cap.y.__file__)), "Đổi YOLOv9-C hoặc đầu vào")
    qa.check(old["driver"] == runtime.pin(Path(local.__file__)) and
             old["tracker"] == runtime.pin(Path(local.tr.__file__)) and tracks["arm"] == "C" and
             tracks["fps"] == 25 and tracks["source"] == "mot" and
             runtime.digest({"one":previous["frames"]}) == tracks["detections"], "Sai local cũ")
    return detector,previous["frames"],old,tracks["local"]["one"]


def evaluate(pred,info,scoring,mot,scorer,video):
    refs = mot.source.reference()
    masked, matches, people = population(scorer,refs,pred["prior"])
    zero = sum(mark==cls==1 and vis==0 for f in refs.values() for _,mark,cls,vis in f.values())
    qa.check(zero == 430 and sum(len(v[0]) for v in masked)==44653, "Thay tập đích")
    previous = runtime.verify(ABCD/"mot-results.json",SCORES)
    old = previous["results"]["C"]
    qa.check(previous["seals"]["C"] == runtime.verify(ABCD/"mot-C.seal",LOCAL)["sha"],
             "Khác dự đoán chấm trước đây")
    opportunities = {a:scoring.events([[dict(id=p[0]) for p in f] for f in seq],matches)
                     for a,seq in pred.items()}
    scores = {}
    for arm,series in pred.items():
        frames = comparisons(series,pred["prior"],masked)
        box = mot.evaluate(series)
        qa.check(box["reference"] == 44653 and box["active"] == info["kept"]
                 and box["tp"] == sum(map(len,matches)) and box["retained"] == sum(len(g) for _,g,_ in frames)
                 and box["IDSW"] == sum(sum(v.values()) for v in opportunities[arm].values()),
                 "Sai mẫu số của BOX-T")
        # TrackEval chỉ nhận các hộp còn lại sau mặt nạ đã khóa, BOX-T vẫn lưu cả hai số.
        metric = te.summary(te.evaluate(frames,dict(box,active=box["retained"])))
        if arm == "prior":
            qa.check(all(old[k]==v for k,v in box.items()) and
                     all(abs(metric[k]-old["hota"][k]) < te.EPS for k in ("HOTA","AssA","DetA")),
                     "Khác kết quả đã niêm phong của nhánh C")
        if arm != "prior":
            qa.check(all(box[k]==scores["prior"]["box"][k] for k in
                        ("active","retained","ignored","tp","fp","fn","countMAE","Frag")),
                     "Gán ID làm thay đổi mặt nạ")
        score = dict(box=box,trackeval=metric,people=len(people),issued=video.real.stats(series)["issued"],
                     vsDuel=scoring.paired(opportunities["duel"],opportunities[arm],people))
        print(arm,round(box["IDF1"],5),round(metric["HOTA"],5),box["IDSW"],metric["IDSW"],flush=True)
        scores[arm] = score
    return scores


def run(root,out):
    qa.check(out.resolve().is_relative_to(root.resolve()) and
             root.resolve().is_relative_to((runtime.ROOT/".cache").resolve()),"Cần thư mục cache mới")
    engine,trace = factors.start(True)
    from . import transfer_video as video
    from scripts import abcd_local as local, abcd_mot as mot, dense_mot_eval as scorer
    from scripts import mot17_trackeval_compat as compat
    from scripts.g04_history_latency import peak_bytes
    scoring, cap = trace.scoring, engine.wild.cap
    inputs = runtime.verify(mot.source.MANIFEST,MANIFEST)
    qa.check(inputs["id"]=="SS-MOT20-03" and inputs["assetClass"]=="real" and
             inputs["license"]=="CC-BY-NC-SA-3.0" and inputs["split"]["images"]==500
             and inputs["split"]["height"]==880 and inputs["split"]["nominalFps"]==25,
             "Đổi quyền hoặc phạm vi")
    previous,expected,old,tracks = history(cap,local)

    def config():
        libs = (qa,trace,factors,video,te,compat,local,mot,mot.source,scorer,scorer.ap,scorer.h)
        return dict(pipeline=scoring.config(Path(__file__),"MOT20-03",libs),policy=runtime.pin(POLICY),
                    parent=HISTORIC,local=LOCAL,scores=SCORES,seed=22012,arms=ARMS,manifest=MANIFEST,
                    trackeval=te.SOURCE,fixture=te.FIXTURE,release=False)

    out.mkdir(exist_ok=False,parents=True)
    cfg = config()
    stamp = runtime.write(out/"config.json",cfg)
    start = perf_counter()
    with patch.object(cap,"out",out):
        cap.main("y",["mot"])
    path = out/"mot-one-y.json"
    detection = runtime.verify(path,runtime.pin(path))
    receipt = runtime.verify(path.with_suffix(".seal"),runtime.pin(path.with_suffix(".seal")))
    qa.check(receipt == dict(detection["stamp"],sha=runtime.pin(path)) and
             previous == dict(detection["stamp"],sha=previous["sha"]) and detection["frames"]==expected,
             "Khác hộp lịch sử")
    local_rows, links = engine.local_tracks(detection["frames"],25,False)
    qa.check(local_rows==tracks, "Khác ByteTrack lịch sử")
    scope = engine.observations.Scope("MOT20","03-1-500","uncalibrated","image-height-6",(1,),25)
    batch = engine.frames(scope,{1:(local_rows,links)},{1:(video.image_project(880),None)})
    results,info,times = engine.run(scope,batch,original_rate=25)
    pred = {a:video.restore(local_rows,results[a]) for a in ARMS}
    qa.check(pred["prior"] == video.real.restore(local_rows,video.real.inputs(local_rows,880)) and
             info["ticks"]==500 and info["kept"]==sum(map(len,tracks)),"Lệch nguồn móc nối")
    pins = scoring.pins(pred)
    seal = runtime.write(out/"seal.json",dict(policy=stamp,predictions=pins,local=old["sha"],
                         detections=runtime.digest(expected),diagnostics=info,release=False))
    print("Đã khóa",seal,flush=True)
    scoring.verify(pred,pins)
    scores = evaluate(pred,info,scoring,mot,scorer,video)
    scoring.verify(pred,pins)
    qa.check(cfg==config() and runtime.pin(out/"seal.json")==seal and
             runtime.pin(path)==receipt["sha"],"Thay đổi nguồn hoặc đầu ra")
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-start,peakProcessBytes=peak_bytes(),
                  peakGPU=engine.wild.torch.cuda.max_memory_allocated(),timings=times,
                  capture=runtime.pin(path.with_suffix(".seal")),captureSeconds=detection["seconds"]))
    print(runtime.write(out/"metrics.json",dict(seal=seal,scores=scores,release=False)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    run(**vars(parser.parse_args()))
