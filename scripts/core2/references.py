"""B01 · Đối chiếu lại phiên cũ bằng đúng bộ chấm sau niêm phong dùng cho Core 2.0."""
import argparse
from pathlib import Path

from scripts.core2 import score, runtime, pairs


PINS = {"C05": "fbdaf6fdb5a041980a7ebc5891abe2b93f91392cb5b00dab21d8e35c39dbe266",
        "C06": "49fcfd92c8eb5d67fc52439e9ef56eb45587a34780ab6a300cf99760850662a6"}


def compare(reference, inputs, rows):
    live = pairs.PairAudit()
    for (_, baseline, universe), frame, tags in zip(reference, rows, inputs[3], strict=True):
        groups = [tuple(map(tuple, p["sources"])) for p in frame]
        live.add(groups, baseline, universe, tags)
    return live.report()


def controls(phase2, previous, key, entry):
    yield "duel", runtime.verify(phase2/"A01"/key/"duel.json", entry["duel"]), entry["duel"], None
    if key == "63am-retail_3":
        return
    original = runtime.verify(previous/"T50"/"seal.json", score.audit.T50)
    for name, frames, expected in score.audit.old_rows(previous, key):
        code = "T50" if name == "covered" else "id5_gap"
        yield code, frames, original["index"][key]["files"][name], expected
    for arm, variant in (("C05", "two"), ("C06", "both")):
        seal = runtime.verify(phase2/arm/"seal.json", PINS[arm])
        table = seal["index"][key]["T50"]
        if table["off"]["sha"] != original["index"][key]["files"]["covered"]:
            raise ValueError("Sai đối chứng T50")
        pin = table[variant]["sha"]
        yield arm, runtime.verify(phase2/arm/key/"T50"/(variant+".json"), pin), pin, None


def run(phase2, previous, output):
    score.audit.driver.engine.torch.set_num_threads(1)
    cfg = dict(a01=score.audit.PIN, t50=score.audit.T50, baseline=score.audit.BASE, phases=PINS,
               code=runtime.pin(Path(__file__)), metric=score.settings())
    index = score.audit.checked(phase2/"A01")["index"]
    baseline = runtime.verify(phase2/"A00"/"baseline.json", cfg["baseline"])
    results = {}
    for key, entry in index.items():
        inputs = score.metric.cohort(key)
        if inputs[0] != entry["meta"]:
            raise ValueError("Sai phiên đối chứng")
        reference = list(score.original(phase2/"A01", key, entry))
        table = {}
        for arm, rows, digest, expected in controls(phase2, previous, key, entry):
            if arm == "duel" and key != "63am-retail_3":
                expected = baseline["results"][key]["duel"]
            summary = score.evaluated(rows, inputs)[0]
            if expected is not None:
                score.audit.verify(summary["metrics"], expected)
            summary["association"] = dict(after=compare(reference, inputs, rows))
            summary["prediction"] = digest
            if summary["association"]["after"]["strictMixed"] != summary["metrics"]["strictMixed"]:
                raise ValueError("Sai đối chiếu nhóm mâu thuẫn")
            table[arm] = summary
            print(key, arm, *(summary["metrics"][k] for k in ("idf1", "switches", "other", "missing")),
                  flush=True)
        results[key] = table
    spec = score.audit.driver.source.CORE
    model = score.audit.read(score.audit.driver.source.GEN/spec["id"]/"predictions.json", spec["prediction"])
    old = score.evaluated(model["frames"], score.metric.cohort("retail0-a"))[0]
    score.audit.verify(old["metrics"], baseline["core"])
    results["retail0-a"] = {"core": dict(old, prediction=spec["prediction"])}
    if (score.audit.checked(phase2/"A01")["index"] != index or cfg["metric"] != score.settings()
            or cfg["code"] != runtime.pin(Path(__file__))):
        raise ValueError("Nguồn đối chứng thay đổi")
    print(runtime.write(output, dict(config=cfg, results=results, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("phase2", type=Path)
    p.add_argument("previous", type=Path)
    p.add_argument("out", type=Path)
    args = p.parse_args()
    run(args.phase2, args.previous, args.out)
