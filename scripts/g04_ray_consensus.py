"""T31 · Đối chiếu trùng ID theo hai tia và lịch sử nguồn."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121", "ss-box-test")]

from packages.identity import ray_consensus as method
from scripts import g04_history_study as study
from scripts.simulation.market_ai_release import sha


def pins():
    return dict(study.pins(), rays=sha(Path(method.__file__)), pairs=sha(Path(method.pairs.__file__)),
                driverRays=sha(Path(__file__)),modes=[study.lab.CONTROL,*method.MODES])


def candidate(base,local,rig,hz,modes):
    feet = list(study.atomic.study.geometry.feet_by_tick(local,rig,len(base)))
    for mode in modes:
        yield mode,*method.refine(base,feet,hz,mode=mode)


if __name__ == "__main__":
    study.lab.main(pins,candidate)
