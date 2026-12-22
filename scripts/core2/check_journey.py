"""R06. Đối chứng âm E01 tại máy. Chỉ làm hỏng bản sao trong bộ nhớ."""
import argparse
from copy import deepcopy
from pathlib import Path

from scripts.core2 import runtime, journey


def run(inputs, pred, digest, truth, ref_pin):
    seal = runtime.verify(pred/"seal.json", digest)
    answers = runtime.verify(truth/"seal.json", ref_pin)
    key = "simulation-1-clean"
    pins = seal["files"][key]
    doc = runtime.verify(pred/(key+".json"), pins["document"])
    trace = runtime.verify(pred/(key+"-trace.json"), pins["trace"])
    ref = runtime.verify(truth/(key+".json"), answers["files"][key])
    data = runtime.verify(inputs/(key+".json"), pins["input"])

    def evaluate(d, t, r):
        return journey.evaluate(d, t, r, data)

    def swap(d, t, r):
        frame = t["source"]["frames"][0]
        camera = frame[0]["camera_id"]
        a, b = [p for p in frame if p["camera_id"] == camera][:2]
        a["detection"], b["detection"] = b["detection"], a["detection"]

    def bad_label(d, t, r):
        r["frames"][0]["people"][next(iter(r["frames"][0]["people"]))][0] = -1

    cases = {
        "fps": lambda d, t, r: d["session"].update(fps=30),
        "clock": lambda d, t, r: t["source"].update(start=10),
        "swap": swap, "label": bad_label,
        "pixel": lambda d, t, r: t["source"]["frames"][0][0].update(pixel=[1, 2]),
        "box": lambda d, t, r: t["source"]["frames"][0][0].update(box=[1, 1, 4, 6]),
        "position": lambda d, t, r: d["session"]["frames"][0][0].update(x=5),
        "scene": lambda d, t, r: d.update(store="other"),
    }
    unblocked = []
    before = evaluate(doc, trace, ref)
    for name, change in cases.items():
        a, b, c = deepcopy(doc), deepcopy(trace), deepcopy(ref)
        change(a, b, c)
        try:
            after = evaluate(a, b, c)
        except ValueError:
            print(name, "blocked")
        else:
            print(name, "missed", before["source"]["mixedGroups"], after["source"]["mixedGroups"])
            unblocked.append(name)
    if unblocked:
        raise ValueError("Chưa chặn "+", ".join(unblocked))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("inputs", type=Path)
    p.add_argument("pred", type=Path)
    p.add_argument("pin")
    p.add_argument("truth", type=Path)
    p.add_argument("ref_pin")
    args = p.parse_args()
    run(args.inputs, args.pred, args.pin, args.truth, args.ref_pin)
