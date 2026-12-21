"""T22 · Phát và chấm trên cùng đầu vào, giữ bộ chấm của T21."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__=="__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from scripts import g04_split_study as lab
from packages.identity import interval_geometry as method, envelope_fusion, view_hypotheses as views
from scripts.simulation.market_ai_release import sha


def pins():
    return dict(lab.pins(), wrapper=sha(Path(__file__)), geometry=sha(Path(method.__file__)),
                fit=sha(Path(envelope_fusion.__file__)), envelope=sha(Path(envelope_fusion.model.__file__)),
                modes=[lab.CONTROL,*method.MODES])


def candidate(base,local,rig,hz,modes):
    _,events = method.split_interval.refine(base,hz,mode="anchor")
    selected = {e["t"] for e in events}
    size = (640,360)
    reduced = {c:[row if t in selected else [] for t,row in enumerate(stream)]
               for c,stream in local.items()}
    samples = envelope_fusion.scan(base,reduced,rig,size)
    rays = {}
    for cam, stream in reduced.items():
        for t in sorted(selected):
            for box in stream[t]:
                key = (t,cam,box[0])
                foot = views.rays(rig[cam],box,size,heights=()).get(0.)
                position = samples[key][2] if key in samples else None
                rays[key] = foot,position
    for mode in modes:
        yield mode,*method.refine(base,hz,rays,mode=mode)


if __name__=="__main__":
    lab.main(pins,candidate)
