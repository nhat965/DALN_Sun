"""T33 · Đo đóng góp và rủi ro khi kết hợp hai cách sửa nguồn."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from packages.identity import verified_union as method
from scripts import g04_ray_guard as prior
from scripts.simulation.market_ai_release import sha

study = prior.trial.study
lab = study.lab
MODES = ["adjacent","all_windows","context","strict_union","context_union"]


def pins():
    return dict(prior.pins(),merge=sha(Path(method.__file__)),driverUnion=sha(Path(__file__)),
                modes=[lab.CONTROL,*MODES])


def candidate(base,local,rig,hz,modes):
    feet = list(study.atomic.study.geometry.feet_by_tick(local,rig,len(base)))
    adjacent, events = prior.guard.refine(base,feet,hz,mode="adjacent")
    if "adjacent" in modes:
        yield "adjacent",adjacent,events
    proposals = {}
    sides = {"strict_union":"all_windows","context_union":"context"}
    for name in ("all_windows","context"):
        if name in modes or any(k in modes and m==name for k,m in sides.items()):
            rows,log = study.method.refine(base,feet,hz,mode=name)
            proposals[name] = log
            if name in modes:
                yield name,rows,log
    for name,old in sides.items():
        if name in modes:
            yield name,*method.merge(base,proposals[old],events,enabled=True)


if __name__ == "__main__":
    lab.main(pins,candidate)
