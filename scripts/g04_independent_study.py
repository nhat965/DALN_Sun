"""T25 · Đối chứng từng phần và thử phép hợp các chỉnh sửa không giao nguồn."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__=="__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from scripts import g04_split_study as lab, g04_interval_consensus as ownership
from scripts import g04_split_geometry as geometry
from packages.identity import independent_fusion as combine
from scripts.simulation.market_ai_release import sha


def pins():
    return dict(lab.pins(), wrapper=sha(Path(__file__)), join=sha(Path(combine.__file__)),
                foot=geometry.pins(), dominant=ownership.pins(),
                modes=[lab.CONTROL,"foot","dominant","joint"])


def candidate(base,local,rig,hz,modes):
    _,foot,a = next(geometry.candidate(base,local,rig,hz,["foot"]))
    _,dominant,b = next(ownership.candidate(base,local,rig,hz,["dominant"]))
    if "foot" in modes:
        yield "foot",foot,a
    if "dominant" in modes:
        yield "dominant",dominant,b
    if "joint" in modes:
        yield "joint",*combine.combine(base,a,b,enabled=True)


if __name__=="__main__":
    lab.main(pins,candidate)
