"""EXT-D26S. Giải thích mất IDTP trên CITIC, CAVIAR, MOT17 và MOT20."""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

from . import runtime,transfer_check as qa,transfer_factors as factors,transfer_id_loss as loss
from . import transfer_detector_replay as detector, transfer_mot17 as street, transfer_trackeval as video_eval

D19 = "a1d7a07d3f0720cb1f571ea533481467c4e8e64a0f5963ff1326878b69df1328"
D22 = "e12819022d121bec2f95b05e595addfbfb5ca2d95e35bd3a5613da09485630fb"


def native(c,evaluator,old,path,rows,expected,folder):
    """Chính bước tiền xử lý MOT17 của D22, không thay quy tắc loại distractor."""
    sequence = old["sequence"]
    length = old["framesInclusive"][1]
    ref,counts = c.parse_reference(c.read(path,old["referenceSha256"],128<<20),length)
    qa.check(counts==old["reference"],"Sai tham chiếu MOT17")
    stats = {}
    with TemporaryDirectory(prefix="d26-",dir=folder) as tmp:
        base = Path(tmp)
        stamp = c.mot.write_mot(base/"gt"/sequence/"gt"/"gt.txt",ref)
        qa.check(stamp==old["stagedReferenceSha256"],"Sai nhãn đã dùng")
        for arm in loss.ARMS:
            c.mot.write_mot(base/"trackers"/arm/"data"/(sequence+".txt"),rows[arm])
        source = evaluator.dataset({"GT_FOLDER":str(base/"gt"),"TRACKERS_FOLDER":str(base/"trackers"),
                    "TRACKERS_TO_EVAL":list(loss.ARMS),"SEQ_INFO":{sequence:length},"SKIP_SPLIT_FOL":True,
                    "PRINT_CONFIG":False})
        for arm in loss.ARMS:
            data = source.get_preprocessed_seq_data(source.get_raw_seq_data(arm,sequence),"pedestrian")
            frames = zip(data["gt_ids"],data["tracker_ids"],data["similarity_scores"],strict=True)
            stats[arm] = loss.box(frames,expected[arm])
    return loss.session(stats)


def run(root,out):
    qa.check(out.resolve().is_relative_to(root.resolve()) and
             root.resolve().is_relative_to((runtime.ROOT/".cache").resolve()),"Cần thư mục cache mới")
    engine,trace = factors.start(False)
    from . import transfer_video as video
    from scripts import abcd_local as local, abcd_mot as mot20, dense_mot_eval as scorer
    from scripts import mot17_c60_score as mot17, mot17_trackeval_compat as compat
    from scripts.g04_history_latency import peak_bytes
    scoring,c = trace.scoring,mot17.c
    base,part,pin,old = factors.BASE["citic"]
    citic = runtime.verify(root/base/"seal.json",pin)
    x01 = runtime.verify(root/"X01a/seal.json",video_eval.X01)
    _,_,p19,m19 = qa.pair(root,"EXT-D19a","EXT-D19b",D19)
    _,_,p22,m22 = qa.pair(root,"EXT-D22a","EXT-D22b",D22)
    p16 = runtime.verify(root/"EXT-D16a/seal.json",runtime.verify(root/"EXT-D16a/metrics.json",
                         detector.D16)["seal"])
    out.mkdir(exist_ok=False,parents=True)
    begin = perf_counter()

    def config():
        extra = (qa,trace,factors,loss,detector,street,video_eval,video,video.capture,video.DEV,
                 detector.crowd,compat,c,c.mot,mot17,mot17.predictor,local,mot20,mot20.source,scorer,
                 scorer.ap,detector.te)
        return dict(pipeline=scoring.config(Path(__file__),"IDTP",extra),policy=runtime.pin(loss.POLICY),
                    seed=22012,citic=pin,caviar=video_eval.X01,mot17=D22,mot20=D19,
                    trackeval=detector.te.SOURCE,arms=loss.ARMS,release=False)

    cfg = config()
    stamp = runtime.write(out/"config.json",cfg)
    rows,pins,paths = {},{},{}
    def record(name,values,check):
        qa.check(name not in rows,"Trùng phiên")
        scoring.verify(values,check)
        pins[name] = scoring.pins(values)
        rows[name] = values
        print("Đã đối chiếu",name,flush=True)

    index,files = video.checked(root/"X00a",factors.VIDEO)
    clips = [k for k in files if k not in video.HALL.cams and not k.startswith("retail-")]
    qa.check(len(clips)==11,"Sai tập CAVIAR")
    for key in clips:
        result,_,_ = video.single(key,video.detections(root/"X00a",files,index,key),index[key])
        record(key,result,x01["predictions"][key])
    with factors.source(root,"citic",engine,citic) as (scope,streams,proj,floor,_,_):
        seq,_,_ = engine.run(scope,engine.frames(scope,streams,proj),floor=floor)
        record("CITIC-Y9",seq,citic["predictions"][part])
    for key in street.HISTORY:
        prior,frames,active,path = street.checked(key,c)
        values,_,_ = street.infer(engine,video,frames,active,prior["sequence"])
        record(prior["sequence"],values,p22["predictions"][key])
        paths[key] = prior,path
    for key,(raw,tracks,_) in detector.inputs(engine,local,p16).items():
        data,links = engine.local_tracks(raw,25,False)
        qa.check(tracks==data,"Đổi MOT20")
        scope = engine.observations.Scope("MOT20","03-1-500","uncalibrated","image-height-6",(1,),25)
        batch = engine.frames(scope,{1:(data,links)},{1:(video.image_project(880),None)})
        outputs,_,_ = engine.run(scope,batch,original_rate=25)
        record("MOT20-"+key,{a:video.restore(data,outputs[a]) for a in detector.crowd.ARMS},
               p19["predictions"][key])
    seal = runtime.write(out/"seal.json",dict(policy=stamp,predictions=pins,release=False))
    print("Đã khóa",seal,flush=True)
    results = {}
    before = runtime.verify(root/"X01a/metrics.json",qa.VIDEO)
    for key in clips:
        mapping = video_eval.caviar_frames(video.labels(key),key,rows[key],scoring)
        results[key] = loss.session({a:loss.box(mapping[a],before["scores"][key][a]) for a in loss.ARMS})
    original = runtime.verify(root/base/"metrics.json",old)
    inside,truth = video.roi_and_labels()
    results["CITIC-Y9"] = loss.floor(scoring,rows["CITIC-Y9"],truth,inside,original["scores"][part])
    evaluator = c.engine("smartstore_ext_d26_trackeval")
    for key,(prior,path) in paths.items():
        name = prior["sequence"]
        results[name] = native(c,evaluator,prior,path,rows[name],m22["scores"][key],out)
    refs = mot20.source.reference()
    for key in ("A","C"):
        name = "MOT20-"+key
        outputs = rows[name]
        mask,_,_ = detector.crowd.population(scorer,refs,outputs["prior"])
        results[name] = loss.session({a:loss.box(detector.crowd.comparisons(outputs[a],outputs["prior"],mask),
                                      m19["scores"][key][a]["box"]) for a in loss.ARMS})
    qa.check(results.keys()==rows.keys() and len(rows)==16,"Thiếu đối chứng")
    for k,seq in rows.items():
        scoring.verify(seq,pins[k])
    qa.check(cfg==config() and seal==runtime.pin(out/"seal.json"),"Đổi cấu hình")
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-begin,peakProcessBytes=peak_bytes()))
    print(runtime.write(out/"metrics.json",dict(seal=seal,sessions=results,release=False)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    run(**vars(parser.parse_args()))
