"""Recheck local benchmark pins and index development failures by block and status."""
import sys
from pathlib import Path
if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/x) for x in ("ss-cu121","ss-box-test")]
from scripts import iga_v1_eval as ev
import json
from collections import Counter


def main():
    p=ev.p0
    config=ev.ROOT/"configs/research/iga-v1.json"
    manifest=json.loads(config.read_bytes())
    for file,pin in manifest["sha256"].items():
        ev.check(p.cav.sha(ev.ROOT/file)==pin,file)
    packets,_,parent=p.replay()
    root=ev.OUT.parent
    for arm,span in (("local",.5),("robust",.5),("block-1",1.),("block-2",2.)):
        ev.OUT=root/arm
        seal=json.loads((ev.OUT/"seal.json").read_bytes())
        result=json.loads((ev.OUT/"results.json").read_bytes())
        ev.check(seal["parent"]==parent and result["seal"]==p.cav.sha(ev.OUT/"seal.json"),arm)
        logs,counts={},Counter()
        for key,_,refs in p.legacy.check.labelled():
            doc=p.read(ev.OUT/(key+".json"),seal["pins"][key])
            rows,flags=ev.render(key,packets[key][0],doc)
            first=next(i for i,row in enumerate(rows) if row)
            log=p.trace(key,rows,refs,result["clips"][key])
            for e in log["events"]:
                a,b=e["before"],e["after"]
                e["bothFinal"]=flags[a][e["oldRow"]] and flags[b][e["newRow"]]
                e["acrossBlock"]=int((a/25-first/25)/span)!=int((b/25-first/25)/span)
                counts["adjacent" if b==a+1 else "gap"]+=1
                counts["boundaryAdjacent"]+=int(e["acrossBlock"] and b==a+1)
                counts["bothFinal"]+=int(e["bothFinal"])
            logs[key]=log
        print(arm,counts,ev.save("failures",dict(counts=counts,logs=logs,parent=result["seal"])))


if __name__=="__main__":
    main()
