"""T46 · Chạy cùng bộ thử đã khóa với T21."""
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.path[:0] = [str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from packages.identity import cycle_segments as model
from scripts import g04_split_study as lab
from scripts.simulation.market_ai_release import sha


def pins():
    return dict(lab.pins(), cycles=sha(Path(model.__file__)), driverCycles=sha(Path(__file__)),
                fusion=sha(Path(model.fusion.__file__)), ledger=sha(Path(model._ledger.__code__.co_filename)),
                modes=[lab.CONTROL, *model.MODES])


def candidate(base, local, rig, hz, modes):
    for mode in modes:
        yield mode, *model.refine(base, hz, mode=mode)


if __name__ == "__main__":
    lab.main(pins, candidate)
