"""T34 · So các nhánh bảo vệ hành trình theo cùng lịch T33."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from packages.identity import journey_guard as guard
from scripts import g04_union_study as prior
from scripts.simulation.market_ai_release import sha


def pins():
    return dict(prior.pins(),journey=sha(Path(guard.__file__)),driverJourney=sha(Path(__file__)),
                modes=[prior.lab.CONTROL,"context_union",*guard.MODES])


def candidate(base,local,rig,hz,modes):
    context,rows,events = next(prior.candidate(base,local,rig,hz,["context_union"]))
    yield context,rows,events
    for mode in guard.MODES:
        yield mode,*guard.refine(base,events,hz,mode=mode)


if __name__ == "__main__":
    prior.lab.main(pins,candidate)
