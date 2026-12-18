"""Development-only block sensitivity, with predictions sealed before scoring."""
import sys
from pathlib import Path
from functools import partial
if __name__ == "__main__":
    sys.path[:0] = [str(Path(__file__).resolve().parents[1]/".tools"/x) for x in ("ss-cu121","ss-box-test")]
from scripts import iga_v1_eval as ev
from packages.iga.engine import Config,track


def main():
    packets, oracle, parent = ev.p0.replay()
    root = ev.OUT
    try:
        for window in (1.,2.):
            cfg = Config(block_s=window)
            ev.OUT = root.parent / f"block-{int(window)}"
            ev.OUT.mkdir(exist_ok=True)
            pins = {}
            for key,packet in packets.items():
                doc,_ = ev.predict(key,packet[0],partial(track,config=cfg))
                ev.render(key,packet[0],doc)
                pins[key] = ev.save(key,doc)
            code = {p.name:ev.p0.cav.sha(p) for p in [Path(__file__),Path(ev.__file__),
                    *(ev.ROOT/"packages/iga"/name for name in
                      ("contracts.py","engine.py","fragments.py","solver.py","ledger.py"))]}
            seal = ev.save("seal",dict(config=vars(cfg),pins=pins,code=code,parent=parent,release=False))
            report = ev.evaluate(packets,oracle,pins)
            print(window,ev.save("results",dict(seal=seal,release=False,**report)),report["totals"])
    finally:
        ev.OUT = root


if __name__ == "__main__":
    main()
