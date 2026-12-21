"""T28 · Tính lại mọi pha extended, đối chiếu đoạn trên đầu vào ngoại tuyến."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121", "ss-box-test")]

from packages.identity import atomic_intervals as atomic
from scripts import g04_windowed_study as study
from scripts.simulation.market_ai_release import sha

lab = study.lab
N = 15  # Nhịp bộ thử đã khóa
MODES = [f"phase_{phase:02d}" for phase in range(N)]


def pins():
    return dict(study.pins(), atomic=sha(Path(atomic.__file__)), driverAtomic=sha(Path(__file__)),
                window=list(study.MODES["extended"]), modes=[lab.CONTROL, *MODES, "unanimous"])


def candidate(base, local, rig, hz, modes):
    if hz != N or list(modes) != [*MODES, "unanimous"]:
        raise ValueError("Cần kiểm tra mọi pha trên lịch đã khóa")
    feet = list(study.geometry.feet_by_tick(local, rig, len(base)))
    proposed = atomic.candidates(base, feet, hz)
    past, delay = study.MODES["extended"]
    phases = []
    for phase, name in enumerate(MODES):
        _, events = study.windowed_fusion.refine(base, feet, hz, enabled=True,
                                                 past=past, lookahead=delay, phase=phase)
        phases.append(events)
        yield name, *atomic.refine(base, proposed, [events], enabled=True)
    yield "unanimous", *atomic.refine(base, proposed, phases, enabled=True)


if __name__ == "__main__":
    lab.main(pins, candidate)
