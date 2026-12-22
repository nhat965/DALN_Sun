"""B03. Tái lập số mốc lệch của các đối chứng cũ trên cùng phép chấm 150 pha."""
import argparse
from pathlib import Path
from . import catalog, gate, runtime, references, score, windows


def run(phase2, previous, base, out):
    score.audit.driver.engine.torch.set_num_threads(1)
    spec = runtime.verify(base/"B01-metrics.json", catalog.B01)
    def settings():
        return dict(code=runtime.pin(Path(__file__)), score=score.settings(), parent=catalog.B01,
                    windows=runtime.pin(Path(windows.__file__)), phases=references.PINS, t50=score.audit.T50,
                    prior=runtime.pin(Path(windows.prior.__file__)), source=runtime.pin(Path(references.__file__)))
    config = settings()
    if (config["score"] != spec["config"]["metric"] or config["t50"] != spec["config"]["t50"]
            or spec["config"]["code"] != runtime.pin(Path(references.__file__))):
        raise ValueError("Bộ chấm hoặc đối chứng bị thay")
    index = score.audit.checked(phase2/"A01")["index"]
    results = {}
    for key, entry in index.items():
        inputs = score.metric.cohort(key)
        ref, frames, summary, control = windows.control_data(phase2, key, inputs, entry)
        source = spec["results"][key]
        if (inputs[0] != entry["meta"] or ref != gate.REFERENCES[key]
                or summary["metrics"] != source[ref]["metrics"]):
            raise ValueError("Sai mốc cũ")
        table = {}
        for arm, rows, digest, _ in references.controls(phase2, previous, key, entry):
            if digest != source[arm]["prediction"] or (arm == ref and rows != frames):
                raise ValueError("Thay đầu vào")
            data = windows.compare(rows, inputs, control)
            gate.phase_integrity(data, source[arm]["metrics"], summary["metrics"])
            table[arm] = data
            print(key, arm, data["anyWorse"], data["lostStarts"], data["newStarts"],
                  data["assessed"]["other"]["total"], data["assessed"]["missing"]["total"], flush=True)
        gate.require(table.keys() == source.keys() and table[ref]["anyWorse"] == 0, "Sai đối chứng")
        results[key] = dict(origin=ref, results=table)
    if score.audit.checked(phase2/"A01")["index"] != index or settings() != config:
        raise ValueError("Đổi đầu vào hoặc mã")
    old = runtime.verify(base/"B02-report.json", "59911769d64cd9f660ff7079380644237e85a7444db32e641bb999a090ef4c64")
    if old["results"] != results or old["release"] is not False:
        raise ValueError("Kết quả khác B02")
    print(runtime.write(out, dict(config=config, results=results, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("phase2", "previous", "base", "out"):
        p.add_argument(arg, type=Path)
    run(**vars(p.parse_args()))
