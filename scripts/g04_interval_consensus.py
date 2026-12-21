"""T24 · Cùng giao thức, đầu vào và đối chứng T21."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__=="__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from scripts import g04_split_study as lab
from packages.identity import interval_consensus as method
from scripts.simulation.market_ai_release import sha


def pins():
    return dict(lab.pins(), wrapper=sha(Path(__file__)), edges=sha(Path(method.coobserved_edges.__file__)),
                consensus=sha(Path(method.__file__)),
                modes=[lab.CONTROL,*method.MODES])


def candidate(base,local,rig,hz,modes):
    for mode in modes:
        yield mode,*method.refine(base,hz,mode=mode)


if __name__=="__main__":
    lab.main(pins,candidate)
