"""IGA from raw sealed numerical detector boxes. Separate observation support from B0."""
from pathlib import Path
import sys
if __name__=="__main__":
    sys.path[:0] = [str(Path(__file__).resolve().parents[1]/".tools"/x) for x in ("ss-cu121","ss-box-test")]
from functools import partial
from scripts import iga_v1_eval as ev
from packages.iga.engine import Config, track


def main():
    p0 = ev.p0
    cfg = Config(block_s=2.)
    source = p0.read(p0.OUT/"seal.json","592228a27b2cc317433ad46aa0dbedb6ad61c52ae3e8a35bac7326395a1923d4")
    base = ev.OUT
    ev.OUT = base.parent/"direct"
    try:
        ev.OUT.mkdir(exist_ok=True)
        clips, pins, elapsed, stats = {}, {}, {}, {}
        for key,item in source["inputs"].items():
            raw = p0.read(p0.BASE/"caviar-dev"/f"caviar-{key}-y.json",item["capture"]["sha"])
            # Only a per-frame row index. No track identifiers or filtering.
            frames = [[[str(j),*row] for j,row in enumerate(frame)] for frame in raw["frames"]]
            doc, elapsed[key] = ev.predict(key,frames,partial(track,config=cfg))
            pins[key] = ev.save(key,doc)
            clips[key] = frames
        code = {p.name:p0.cav.sha(p) for p in [Path(__file__),Path(ev.__file__),
                *(ev.ROOT/"packages/iga"/name for name in
                  ("contracts.py","engine.py","fragments.py","solver.py","ledger.py"))]}
        seal = ev.save("seal",dict(code=code,inputs=source["inputs"],predictions=pins,
                     config=vars(cfg),assetClass="real",release=False,nominalHz=25))
        for key,_,refs in p0.legacy.check.labelled():
            rows,flags = ev.render(key,clips[key],p0.read(ev.OUT/(key+".json"),pins[key]))
            score = p0.legacy.evaluate((rows,rows,[],pins[key]),refs)["new"]
            stats[key] = dict(score,**ev.audit(rows,flags,refs),frames=len(rows),scored=len(refs))
        ev.check(stats.keys()==pins.keys(),"clip roster")
        result = dict(clips={k:ev.summarize([s]) for k,s in stats.items()},totals=ev.summarize(stats.values()),
                      seal=seal,release=False,scope="all detection candidates, including low-confidence boxes")
        print(ev.save("results",result),result["totals"],sum(elapsed.values()))
    finally:
        ev.OUT = base


if __name__=="__main__":
    main()
