"""T32 · Giữ chủ đa góc và kiểm hai biên liền kề."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121", "ss-box-test")]

from scripts import g04_ray_consensus as trial
from scripts.simulation.market_ai_release import sha
from packages.identity import ray_guard as guard


def pins():
    return dict(trial.pins(), guard=sha(Path(guard.__file__)),driverGuard=sha(Path(__file__)),
                modes=[trial.study.lab.CONTROL,"two_sides",*guard.MODES])


def candidate(base,local,rig,hz,modes):
    feet = list(trial.study.atomic.study.geometry.feet_by_tick(local,rig,len(base)))
    for mode in modes:
        method = guard.rays if mode=="two_sides" else guard
        yield mode,*method.refine(base,feet,hz,mode=mode)


if __name__ == "__main__":
    trial.study.lab.main(pins,candidate)
