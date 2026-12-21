"""T29 · So các cửa sổ dựa trên cùng lịch sử nguồn cục bộ."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121", "ss-box-test")]

from packages.identity import interval_history as method
from scripts import g04_atomic_study as atomic
from scripts.simulation.market_ai_release import sha

lab = atomic.lab


def pins():
    return dict(atomic.pins(), history=sha(Path(method.__file__)), driverHistory=sha(Path(__file__)),
                modes=[lab.CONTROL, *method.MODES])


def candidate(base, local, rig, hz, modes):
    feet = list(atomic.study.geometry.feet_by_tick(local, rig, len(base)))
    for mode in modes:
        yield mode, *method.refine(base, feet, hz, mode=mode)


if __name__ == "__main__":
    lab.main(pins, candidate)
