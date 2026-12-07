"""Run registered CPU-only RetailAction D3 and D4 oracle diagnostics."""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
import numpy as np
import torch
from packages.retailaction_spatial_diagnostics import (
    BATCH, CLASSES, CONTACT_HEADS, LR, SEED, SETTINGS, STEPS, ContactHead, TemporalHead,
    class_mean_intervals, contact_metrics, fit_standardizer, interval_metrics,
    masked_contact_mse, rank_mean_points, temporal_inputs, tiny_temporal_indices,
)

DATASET_REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
EVENT_KEY = re.compile(r"train/([0-9]{6})/[0-9]+")
SOURCES = ("packages/retailaction_spatial_diagnostics/__init__.py", "scripts/run_ra06_spatial_diagnostics.py",
           "tests/python/test_ra06_spatial_diagnostics.py")
COHORTS = ("S1", "DEV", "TINY_BALANCED")
RANKS = ("rank0", "rank1")


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verified(path, pin):
    if digest(path) != pin:
        raise ValueError(f"Digest mismatch for {path}")
    return json.loads(path.read_bytes())


def write(path, value):
    with path.open("x", encoding="utf-8") as stream:
        json.dump(value, stream, indent=2, allow_nan=False)
        stream.write("\n")


def checked_cohort(report, name, pin):
    source = report / "ORACLE_INTERVAL_DIAGNOSTIC" / f"{name}.json"
    value = verified(source, pin)
    if (value["dataset_revision"] != DATASET_REVISION or value["cohort"] != name
            or value["scope"] != "ORACLE_INTERVAL_DIAGNOSTIC"
            or value["use_as_event_engine_prediction"] is not False):
        raise ValueError(f"Invalid cohort identity: {name}")
    rows = value["events"]
    seen = set()
    for row in rows:
        key = row["event_key"]
        if (key in seen or EVENT_KEY.fullmatch(key) is None or row["class"] not in CLASSES
                or not 0 <= row["start"] <= row["end"] <= 1
                or type(row["clip_event_count"]) is not int or row["clip_event_count"] < 1):
            raise ValueError(f"Invalid event {key}")
        seen.add(key)
        masks = row["contact_available_by_rank"]
        if set(masks) != set(RANKS) or any(type(mask) is not bool for mask in masks.values()):
            raise ValueError(f"Invalid contact mask for {key}")
        for rank, available in masks.items():
            if available:
                point = row["contact_by_rank"][rank]
                if not all(0 <= point[axis] <= 1 for axis in ("x", "y")):
                    raise ValueError(f"Invalid normalized contact for {key}")
    return rows


def load_inputs(report, registry_sha, feature_sha):
    registry = verified(report / "EXPERIMENT_REGISTRY.json", registry_sha)
    policy = registry["spatial_diagnostics"]
    if policy["settings"] != SETTINGS or registry["diagnostic_feature_manifest_sha256"] != feature_sha:
        raise ValueError("Spatial settings or feature pin drift")
    for name in SOURCES:
        pin = policy["source_hashes"][name]
        if digest(HERE / name) != pin or registry["source_hashes"][name] != pin:
            raise ValueError(f"Spatial source drift: {name}")
    cohorts = {name: checked_cohort(report, name, policy["cohort_hashes"][name]) for name in COHORTS}
    fitting, dev, tiny = map(cohorts.get, COHORTS)
    fit_map = {row["event_key"]: row for row in fitting}
    if len(fitting) != 1220 or len(dev) != 1000 or len(tiny) != 24:
        raise ValueError("Spatial cohort counts drifted")
    if any(fit_map.get(row["event_key"]) != row for row in tiny):
        raise ValueError("Tiny event outside registered fitting")
    if {EVENT_KEY.fullmatch(row["event_key"])[1] for row in fitting} & {
            EVENT_KEY.fullmatch(row["event_key"])[1] for row in dev}:
        raise ValueError("Fitting and development share clips")
    folder = report / "DIAGNOSTIC_FEATURES"
    manifest = verified(folder / "manifest.json", feature_sha)
    event_keys = [row["event_key"] for row in fitting + dev]
    if (manifest["dataset_revision"] != DATASET_REVISION or manifest["test_selected"] is not False
            or manifest["use_as_event_engine_prediction"] is not False or manifest["event_keys"] != event_keys):
        raise ValueError("Feature scope or event join drift")
    whole_keys = manifest["whole_keys"]
    if (len(whole_keys) != 3376 or len(set(map(tuple, whole_keys))) != len(whole_keys)
            or any(len(key) != 2 or key[0] != "train" or not re.fullmatch(r"[0-9]{6}", key[1])
                   for key in whole_keys)):
        raise ValueError("Whole feature split/key drift")
    if len(set(event_keys)) != len(event_keys):
        raise ValueError("Duplicate event feature keys")
    arrays = {}
    for name, spec in manifest["files"].items():
        path = folder / spec["path"]
        if not path.resolve().is_relative_to(folder.resolve()) or digest(path) != spec["sha256"]:
            raise ValueError(f"Feature payload drift: {name}")
        array = np.load(path, mmap_mode="r", allow_pickle=False)
        if list(array.shape) != spec["shape"] or str(array.dtype) != spec["dtype"] or array.flags.writeable:
            raise ValueError(f"Array contract drift: {name}")
        arrays[name] = array
    whole, maps = arrays["whole-l1.npy"], arrays["oracle-l1-maps.npy"]
    if (whole.shape != (3376, 386) or maps.shape != (2220, 2, 24, 2, 2)
            or whole.dtype != np.float32 or maps.dtype != np.float32):
        raise ValueError("Spatial array contract drift")
    print(json.dumps({"stage": "verified_input", "registry_sha256": registry_sha, "feature_manifest_sha256": feature_sha,
                      "device": "cpu", "torch_version": torch.__version__, "numpy_version": np.__version__,
                      "cohort_counts": {key: len(rows) for key, rows in cohorts.items()}}), flush=True)
    return cohorts, whole, maps, {sid: i for i, (_, sid) in enumerate(whole_keys)}, {
        key: i for i, key in enumerate(event_keys)
    }


def train(factory, x, y, loss, mask=None):
    torch.manual_seed(SEED)
    model = factory()
    optimizer = torch.optim.Adam(model.parameters(), lr=LR)
    rng = np.random.default_rng(SEED)
    x, y = torch.from_numpy(x), torch.from_numpy(y)
    mask = torch.from_numpy(mask) if mask is not None else None

    def compute(index):
        selected = (mask[index],) if mask is not None else ()
        return loss(model(x[index]), y[index], *selected)

    initial = {name: value.clone() for name, value in model.state_dict().items()}
    with torch.no_grad():
        initial_mse = float(compute(slice(None)))
    trace = []
    while len(trace) < STEPS:
        permutation = rng.permutation(len(x))
        for offset in range(0, len(x), BATCH):
            index = permutation[offset:offset + BATCH]
            optimizer.zero_grad(set_to_none=True)
            objective = compute(index)
            if not torch.isfinite(objective):
                raise RuntimeError("NONFINITE_SPATIAL_LOSS")
            objective.backward()
            optimizer.step()
            trace.append(float(objective.detach()))
            if len(trace) == STEPS:
                break
    with torch.no_grad():
        final_mse = float(compute(slice(None)))
    if not np.isfinite([initial_mse, final_mse]).all():
        raise RuntimeError("NONFINITE_SPATIAL_FITTING_MSE")
    if not any(not torch.equal(value, initial[name]) for name, value in model.state_dict().items()):
        raise RuntimeError("SPATIAL_MODEL_DID_NOT_UPDATE")
    return model.eval(), {"initial_mse": initial_mse, "final_mse": final_mse, "updates": len(trace),
                          "loss_trace": trace, "parameters": sum(p.numel() for p in model.parameters())}


def predict(model, x):
    with torch.inference_mode():
        output = torch.cat([model(batch) for batch in torch.from_numpy(x).split(BATCH)]).numpy()
    if not np.isfinite(output).all():
        raise RuntimeError("NONFINITE_SPATIAL_PREDICTION")
    return output


def supervise_temporal(out, fitting, dev, whole, lookup):
    def singles(rows):
        return [row for row in rows if row["clip_event_count"] == 1]

    fit, hold = singles(fitting), singles(dev)
    if any(len({EVENT_KEY.fullmatch(row["event_key"])[1] for row in rows}) != len(rows)
           for rows in (fit, hold)):
        raise ValueError("Duplicate single-event clips")

    def data(rows):
        pos = [lookup[EVENT_KEY.fullmatch(row["event_key"])[1]] for row in rows]
        x = whole[pos]
        if not np.isfinite(x).all():
            raise ValueError("Non-finite whole features")
        return x, np.asarray([[row["start"], row["end"]] for row in rows], dtype=np.float32), np.asarray(
            [row["class"] for row in rows])

    def fit_run(rows):
        x, y, classes = data(rows)
        if set(classes) != set(CLASSES):
            raise ValueError("Missing action in D3 fitting baseline")
        standardizer = fit_standardizer(x)
        model, receipt = train(TemporalHead, temporal_inputs(x, rows, standardizer), y,
                               torch.nn.functional.mse_loss)
        constant = class_mean_intervals(y, classes, classes)
        receipt.update(class_mean_mse=float(np.mean((constant - y)**2)),
                       fitting_event_keys=[row["event_key"] for row in rows])
        return model, receipt, standardizer, y, classes

    tiny = [fit[i] for i in tiny_temporal_indices(fit)]
    _, tiny_receipt, _, _, _ = fit_run(tiny)
    gate = tiny_receipt["final_mse"] < min(tiny_receipt["initial_mse"], tiny_receipt["class_mean_mse"])
    result = {"asset_class": "real", "scope": SETTINGS["d3"]["scope"], "use_as_event_engine_prediction": False,
              "tiny": tiny_receipt, "tiny_gate": gate, "expanded": None, "supports": {
                  name: {"included_single_event_clips": len(kept), "excluded_multievent_rows": len(original)-len(kept),
                         "excluded_multievent_clips": len({EVENT_KEY.fullmatch(row["event_key"])[1]
                                                          for row in original if row["clip_event_count"] > 1})}
                  for name, original, kept in (("fitting", fitting, fit), ("development", dev, hold))}}
    if gate:
        model, evidence, standardizer, fit_targets, fit_classes = fit_run(fit)
        result["expanded"] = evidence
        for label, rows in (("fitting", fit), ("development", hold)):
            x, y, classes = data(rows)
            prediction = predict(model, temporal_inputs(x, rows, standardizer))
            baseline = class_mean_intervals(fit_targets, fit_classes, classes)
            evidence[label] = {"model": interval_metrics(prediction, y, classes),
                               "class_mean": interval_metrics(baseline, y, classes)}
            write(out / f"d3-{label}-event-evidence.json", [
                {"event_key": row["event_key"], "target": truth.tolist(), "prediction": predicted.tolist(),
                 "fitting_mean": reference.tolist(), "class": row["class"]}
                for row, truth, predicted, reference in zip(rows, y, prediction, baseline)])
        torch.save({"model": model.state_dict(), "mean": torch.from_numpy(standardizer[0]),
                    "scale": torch.from_numpy(standardizer[1])}, out / "d3-final.pt")
        evidence["checkpoint_sha256"] = digest(out / "d3-final.pt")
    write(out / "d3.json", result)


def supervise_contact(out, fitting, dev, tiny, maps, lookup):
    def data(rows):
        x = maps[[lookup[row["event_key"]] for row in rows]]
        if not np.isfinite(x).all():
            raise ValueError("Non-finite spatial features")
        y = np.zeros((len(rows), 2, 2), dtype=np.float32)
        mask = np.zeros((len(rows), 2), dtype=bool)
        for i, row in enumerate(rows):
            for j, rank in enumerate(RANKS):
                if row["contact_available_by_rank"][rank]:
                    point = row["contact_by_rank"][rank]
                    y[i, j], mask[i, j] = [point["x"], point["y"]], True
        return x, y, mask

    small = data(tiny)
    fit, hold = data(fitting), data(dev)
    result = {"asset_class": "real", "scope": SETTINGS["d4"]["scope"], "use_as_event_engine_prediction": False,
              "coordinate_system": "source normalized image XY, per rank; normalized coordinates unchanged by full-frame resize",
              "heads": {}}
    for kind in CONTACT_HEADS:
        def fit_run(values):
            x, y, mask = values
            keep = mask.any(axis=1)
            return train(lambda: ContactHead(kind), x[keep], y[keep], masked_contact_mse, mask[keep])

        model, receipt = fit_run(small)
        x, y, mask = small
        prediction = predict(model, x)
        constant = rank_mean_points(y, mask, len(x))
        observed = contact_metrics(prediction, y, mask, tiny)
        baseline = contact_metrics(constant, y, mask, tiny)
        gate = receipt["final_mse"] <= .5 * receipt["initial_mse"] and all(
            observed[str(rank)]["all"]["mean"] < baseline[str(rank)]["all"]["mean"] for rank in range(2))
        head = {"tiny": {**receipt, "model": observed, "rank_mean": baseline}, "tiny_gate": gate, "expanded": None}
        result["heads"][kind] = head
        if gate:
            model, evidence = fit_run(fit)
            head["expanded"] = evidence
            for label, rows, values in (("fitting", fitting, fit), ("development", dev, hold)):
                x, y, mask = values
                prediction = predict(model, x)
                constant = rank_mean_points(fit[1], fit[2], len(x))
                evidence[label] = {"model": contact_metrics(prediction, y, mask, rows),
                                   "rank_mean": contact_metrics(constant, y, mask, rows)}
                write(out / f"d4-{kind}-{label}-event-evidence.json", [
                    {"event_key": row["event_key"], "class": row["class"], "available": visible.tolist(),
                     "target": [point.tolist() if flag else None for point, flag in zip(truth, visible)],
                     "prediction": predicted.tolist(), "fitting_mean": reference.tolist()}
                    for row, truth, predicted, reference, visible in zip(rows, y, prediction, constant, mask)])
            checkpoint = out / f"d4-{kind}-final.pt"
            torch.save({"model": model.state_dict()}, checkpoint)
            evidence["checkpoint_sha256"] = digest(checkpoint)
    write(out / "d4.json", result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--registry-sha", required=True)
    parser.add_argument("--feature-sha", required=True)
    parser.add_argument("--report", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    if args.out.exists():
        parser.error("Output must be new")
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    cohorts, whole, maps, whole_lookup, event_lookup = load_inputs(args.report, args.registry_sha, args.feature_sha)
    args.out.mkdir(parents=True, exist_ok=False)
    supervise_temporal(args.out, cohorts["S1"], cohorts["DEV"], whole, whole_lookup)
    supervise_contact(args.out, cohorts["S1"], cohorts["DEV"], cohorts["TINY_BALANCED"], maps, event_lookup)
    print(json.dumps({"stage": "COMPLETE", "output": str(args.out), "test_selected": False}), flush=True)


if __name__ == "__main__":
    main()
