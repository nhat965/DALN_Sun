"""T27 và S06 · Kiểm biên xử lý theo giây sau ID5 gap. Đầu vào vẫn là ngoại tuyến."""
import os
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[1]
if __name__=="__main__":
    sys.path[:0]=[str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from packages.identity import windowed_fusion
from scripts import g04_independent_study as t25, g04_split_profile as geometry
from scripts.simulation.market_ai_release import sha

lab=t25.lab
MODES={"no_next":(3,0),"local":(3,1),"extended":(10,1)}


def phase():
    number=int(os.environ.get("SMARTSTORE_BLOCK_PHASE","0"))
    if not 0<=number<15:
        raise ValueError("Sai pha trên tập phát triển 15 Hz")
    return number


def pins():
    return dict(t25.pins(),policyT25=t25.pins(),window=sha(Path(windowed_fusion.__file__)),
                driverWindow=sha(Path(__file__)),samples=sha(Path(geometry.__file__)),phase=phase(),
                modes=[lab.CONTROL,"full",*MODES])


def candidate(base,local,rig,hz,modes):
    feet=list(geometry.feet_by_tick(local,rig,len(base)))
    yield "full",*windowed_fusion.apply(base,feet,hz)
    for mode,(past,future) in MODES.items():
        yield mode,*windowed_fusion.refine(base,feet,hz,enabled=True,past=past,
                                           lookahead=future,phase=phase())


if __name__=="__main__":
    lab.main(pins,candidate)
