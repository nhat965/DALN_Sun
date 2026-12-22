"""Chạy lại hoặc tiếp quản bằng chứng Phase 2 trên CPU. Không ghi vào tệp đã có."""
import argparse
import os
from pathlib import Path
import subprocess
import sys

from scripts.phase2_check import A02,A03,BASE,PINS,TRACE,check,digest,read,require

STAGES={"C01b":"regroup","C02":"partition","C03":"centres","C04":"exchange","C05":"bridge","C06":"owner"}
E02="35937fa1c7caa95931d58c4b13fa82148508f0ca05024b73cd0113790d5cb117"
E03="3e6352acd2996157e4a1419ef158a90cfc40fc2f2abd062d6cf39aec1d8b6939"


def main():
    p=argparse.ArgumentParser(description=__doc__)
    for arg in ("root","previous","retail","parent"):
        p.add_argument(arg,type=Path)
    p.add_argument("--resume",action="store_true")
    p.add_argument("--sensitivity",action="store_true")
    args=p.parse_args()
    root=args.root
    require(all(x.is_dir() for x in (args.retail,args.previous,args.parent)),"Thiếu đầu vào")
    root.mkdir(parents=True,exist_ok=args.resume)
    os.environ.update(CUDA_VISIBLE_DEVICES="-1",OMP_NUM_THREADS="1",OPENBLAS_NUM_THREADS="1",
                      SMARTSTORE_MMPTRACK_ROOT=str(args.retail.resolve()))

    def launch(name,*argv):
        subprocess.run([sys.executable,"-X","utf8","-B","-m","scripts."+name,*map(str,argv)],check=True)

    def ensure(path,pin,module,*argv):
        if not path.exists():
            launch(module,*argv)
        read(path,pin)

    ensure(root/"A00/baseline.json",BASE,"replay_research_control",root/"A00",
           "--retail",args.retail,"--parent",args.parent)
    ensure(root/"A01/seal.json",TRACE,"phase2_trace",root/"A01")
    ensure(root/"A02-audit.json",A02,"phase2_audit",root,args.previous,root/"A02-audit.json")
    ensure(root/"A03-events.json",A03,"phase2_evidence",root,root/"A03-events.json")
    for stage,name in STAGES.items():
        folder=root/stage
        argv=[root,args.previous,folder] if stage=="C04" else [root,folder]
        if not (folder/"seal.json").exists():
            launch("phase2_"+name,*argv)
        ensure(folder/"metrics.json",PINS[stage],"phase2_"+name,*argv,"--score",digest(folder/"seal.json"))
    ensure(root/"E02.json",E02,"phase2_links",root,root/"E02.json")
    ensure(root/"E03.json",E03,"phase2_origins",root,root/"E03.json")
    check(root)
    if args.sensitivity and not (root/"S01.json").exists():
        launch("phase2_sensitivity",root,root/"S01.json")


if __name__=="__main__":
    main()
