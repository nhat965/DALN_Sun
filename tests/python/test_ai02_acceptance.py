"""Model-free acceptance probes for the AI-02 candidate.

The CLI is used only by the Node harness. It runs the production worker, with
fault injection at selected input/transport boundaries.
"""

import hashlib
import json
import math
import os
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

import pytest

from packages.physicalai_detection import authority, evaluator, metrics, producer, worker
from packages.physicalai_detection.fixture import StubDetector, create_fixture


ROOT = Path(__file__).resolve().parents[2]
SCRATCH = ROOT / "reports" / "generated" / "m5-qa-02"
LIMIT = 64 * 1024 * 1024
POLICIES = ("B_IMAGE_CLIPPED", "A_RAW_GT_SAME_PREDICTIONS")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"),
                      allow_nan=False).encode("utf8")


def read(path):
    return json.loads(path.read_bytes())


def require_scratch(path):
    path = Path(path).resolve()
    assert path.is_relative_to(SCRATCH.resolve()) and path != SCRATCH.resolve()
    assert SCRATCH.resolve() == SCRATCH
    return path


def check_budget():
    assert sum(p.stat().st_size for p in SCRATCH.rglob("*") if p.is_file()) <= LIMIT


@pytest.fixture
def work(monkeypatch):
    assert "SMARTSTORE_NVIDIA_DETECTION_EXECUTION" not in os.environ
    assert SCRATCH.resolve() == SCRATCH
    SCRATCH.mkdir(parents=True, exist_ok=True)
    check_budget()
    with tempfile.TemporaryDirectory(prefix="python-", dir=SCRATCH) as directory:
        for var in ("TMP", "TEMP", "TMPDIR", "SQLITE_TMPDIR"):
            monkeypatch.setenv(var, directory)
        yield Path(directory)
        check_budget()


def test_ai_r01_producer_interrupted(work):
    import numpy as np

    camera = "camera_0361"
    selection = {"kind": "FIXTURE", "camera_ids": [camera], "start": 0,
                 "end_exclusive": 3, "stride": 1}
    output = work / "bundle"

    def observations():
        yield {"context": authority.fixture_context(camera, 0),
               "rgb": np.zeros((1080, 1920, 3), dtype=np.uint8)}
        assert not (output / "run-manifest.json").exists()
        raise InterruptedError("synthetic producer failure")

    with pytest.raises(InterruptedError, match="synthetic producer failure"):
        producer.write_bundle(output, observations(), StubDetector(), selection)

    assert not (output / "run-manifest.json").exists()
    assert not (output / "run-manifest.pending.json").exists()
    rows = [json.loads(line) for line in (output / "coverage.jsonl").read_bytes().splitlines()]
    assert [(r["source_frame_index"], r["status"], r["prediction_count"]) for r in rows] == [
        (0, "PROCESSED_DETECTIONS", 1), (1, "FAILED", 0), (2, "UNPROCESSED", 0),
    ]
    failure = output / "FAILED.json"
    assert failure.stat().st_size <= 4096
    assert read(failure)["status"] == "FAILED"


FROZEN = [
    ("protocol", "configs/evaluation/physicalai-detection-1.0.0.json"),
    ("producer", "configs/detection/physicalai-yolox-tiny-1.0.0.json"),
    ("source_policy", "configs/sources/physicalai-scene041-1.0.0.json"),
    ("manifest", "datasets/manifests/physicalai-smartspaces-scene041.json"),
    ("model_config", "configs/models/yolox-tiny-0.1.1rc0.json"),
]


@pytest.mark.parametrize("key,relative", FROZEN)
def test_ai_r03_frozen_bytes(work, monkeypatch, key, relative):
    if not hasattr(authority, "read_pinned_json"):
        pytest.skip("NOT_RUN: candidate pinned JSON interface unavailable")
    # Keep tracked configs untouched. All five files are tiny copies under scratch.
    for _, item in FROZEN:
        target = work / item
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes((ROOT / item).read_bytes())
    monkeypatch.setattr(authority, "ROOT", work)
    target = work / relative
    original = target.read_bytes()
    parsed = json.loads(original)
    altered = json_bytes({**parsed, "m5_qa_02_mutation": True})
    replacement = target.with_suffix(".replacement")
    real_open = Path.open
    reads = 0

    def swapping_open(path, *args, **kwargs):
        nonlocal reads
        stream = real_open(path, *args, **kwargs)
        if path != target or (args and args[0] != "rb"):
            return stream

        class SwapAfterClose:
            def __enter__(self):
                return stream.__enter__()

            def __exit__(self, *error):
                nonlocal reads
                result = stream.__exit__(*error)
                reads += 1
                if reads == 1:
                    replacement.write_bytes(altered)
                    replacement.replace(target)
                return result

        return SwapAfterClose()

    with patch.object(Path, "open", swapping_open):
        assert authority.frozen()[key] == parsed
    assert reads == 1 and target.read_bytes() == altered
    with pytest.raises(ValueError, match=f"FROZEN_{key.upper()}"):
        authority.frozen()
    replacement.write_bytes(original)
    replacement.replace(target)
    assert authority.frozen()[key] == parsed



def test_ai_r03_admission_consumes_pinned_source_snapshot(work, monkeypatch):
    if not hasattr(authority, "read_pinned_json"):
        pytest.skip("NOT_RUN: candidate source snapshot interface unavailable")

    # Keep both the substituted config tree and the bundle below the QA scratch root.
    generated = work / "reports" / "generated"
    generated.mkdir(parents=True)
    bundle = Path(create_fixture(generated)["bundle"])
    for _, relative in FROZEN:
        target = work / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes((ROOT / relative).read_bytes())
    monkeypatch.setattr(authority, "ROOT", work)
    snapshot = authority.frozen()
    path = work / dict(FROZEN)["source_policy"]
    changed = read(path)
    changed["timeline"]["pilot_pts_step"] = 513  # pinned value is 512
    changed["camera_ids"].reverse()
    replacement = path.with_suffix(".replacement")
    replacement.write_bytes(json_bytes(changed))
    replacement.replace(path)

    with pytest.raises(ValueError, match="FROZEN_SOURCE_POLICY"):
        authority.frozen()

    # An already pinned operation must use A for coverage, prediction and camera binding.
    with authority.Bundle(bundle, generated, configuration=snapshot) as admitted:
        assert len(admitted.keys) == 6
        assert admitted.coverage[("camera_0361", 2)]["timestamp"]["ticks"] == 1024
        assert [row["box"] for row in admitted.predictions(0, 2)] == [[0, 0, 10, 10]]
        assert admitted.predictions(1, 2) == []


def test_t08_same_score_reversed_input():
    truth = [{"object_id": 1, "line": 1, "xywh": [0, 0, 10, 10]}]
    a = {"id": "a", "score": .9, "camera": 0, "frame": 2, "box": [20, 0, 30, 10]}
    b = {**a, "id": "b", "box": [0, 0, 10, 10]}
    semantic = []
    for order in ([a, b], [b, a]):
        for policy in POLICIES:
            matches = metrics.match_image(order, truth, .5, policy)
            assert [(row["id"], row["tp"], row["gt"]) for row in matches] == [
                ("a", False, None), ("b", True, [1, 1]),
            ]
        result = metrics.evaluate_images(
            [{"camera": 0, "frame": 2, "eligible": True, "gt": truth, "predictions": order}], (0,),
        )
        for policy in POLICIES:
            pooled = result["policies"][policy]["pooled"]
            assert [pooled["counts"][key] for key in ("TP", "FP", "FN")] == [1, 1, 0]
            assert pooled["metrics"]["ap50"]["value"] == .5
        semantic.append(sha(json_bytes(result)))
    assert semantic[0] == semantic[1]


def rewrite_prediction(bundle, update):
    manifest_file = bundle / "run-manifest.json"
    manifest = read(manifest_file)
    shard = next(s for s in manifest["shards"] if s["integrity"]["record_count"])
    file = bundle / shard["relative_path"]
    records = [json.loads(line) for line in file.read_bytes().splitlines()]
    update(records[-1])
    data = b"".join(json_bytes(record) + b"\n" for record in records)
    file.write_bytes(data)
    shard["integrity"].update(sha256=sha(data), size_bytes=len(data))
    manifest_file.write_bytes(json_bytes(manifest) + b"\n")


@pytest.mark.parametrize("score,valid", [(.10, True), (math.nextafter(.10, -math.inf), False)])
def test_t15_sealed_score_boundary(work, score, valid):
    fixture = create_fixture(work)
    bundle = Path(fixture["bundle"])
    rewrite_prediction(bundle, lambda row: row["payload"]["detection_score"].update(value=score))
    if not valid:
        with pytest.raises(ValueError, match="PRODUCER_SCORE_SUPPORT"):
            with authority.Bundle(bundle, work):
                pytest.fail("below-floor prediction was admitted")
        return
    with authority.Bundle(bundle, work) as admitted:
        report = evaluator.evaluate_bundle(admitted, fixture["gt"])
    for policy in POLICIES:
        assert report["results"]["policies"][policy]["pooled"]["counts"]["TP"] == 1


def tamper_report(output, result, scenario):
    report_file = output / "results.json"
    scalar_file = output / "scalar-results.jsonl"
    pending = output / "evaluation.pending.json"
    report = read(report_file)
    if scenario == "bad-hash":
        scalar_file.write_bytes(scalar_file.read_bytes().replace(b'":', b'": ', 1))
        return
    if scenario == "eligible":
        report["results"]["eligible_images_by_camera"] = {"0": 2, "1": 0}
    if scenario.startswith(("gt-", "pred-")):
        field, scope = scenario.split("-")
        for policy in POLICIES[:1] if scope == "one" else POLICIES:
            a, b = (report["results"]["policies"][policy]["per_camera"][key]["counts"]
                    for key in ("0", "1"))
            if field == "gt":
                a["GT"] += 1
                a["FN"] += 1
                b["GT"] -= 1
                b["FN"] -= 1
            else:
                for key in ("predictions", "TP"):
                    a[key] -= 1
                    b[key] += 1
                a["FN"] += 1
                b["FN"] -= 1
    if scenario == "semantic":
        report["semantic_sha256"] = "0" * 64
    else:
        content = {k: v for k, v in report.items()
                   if k not in {"semantic_sha256", "input_bundle_byte_sha256"}}
        report["semantic_sha256"] = sha(json_bytes(content))
    scalars = list(evaluator.scalar_results(report))
    if scenario == "scalar-order":
        scalars[0], scalars[1] = scalars[1], scalars[0]
    report_file.write_bytes(json_bytes(report) + b"\n")
    scalar_file.write_bytes(b"".join(json_bytes(row) + b"\n" for row in scalars))
    evidence = {"semantic_sha256": report["semantic_sha256"], "scalar_count": len(scalars),
                "results_sha256": sha(report_file.read_bytes()),
                "scalar_sha256": sha(scalar_file.read_bytes())}
    pending.write_bytes(json_bytes({"status": "PENDING_CONTRACT_VALIDATION", **evidence}) + b"\n")
    result.update(evidence, pending_sha256=sha(pending.read_bytes()))


def instrument_worker(scenario, work, gt_path):
    """Run the real worker; alter only fixture files or the test transport."""
    admitted = False
    request = None
    output = None
    receive, send, jsonl = worker.receive, worker.send, authority.jsonl
    trace = work / f"{scenario}.trace"

    def mark(event):
        with trace.open("a", encoding="utf8") as log:
            log.write(event + "\n")

    def record_access(event, args):
        if event == "open" and isinstance(args[0], (str, bytes, os.PathLike)):
            if os.path.normcase(os.fsdecode(args[0])) == os.path.normcase(str(gt_path)):
                mark("GT_AFTER" if admitted else "GT_BEFORE")
                if not admitted:
                    raise AssertionError("Python opened GT before prediction admission")

    sys.addaudithook(record_access)

    def mutate():
        rewrite_prediction(Path(request["bundle_directory"]),
                           lambda r: r["payload"]["bounding_box"].update(values=[5, 0, 15, 10]))

    def receive_request():
        nonlocal request, output
        message = receive()
        if request is None:
            request = message
            mark("FIRST_REQUEST")
            assert set(request) == {
                "mode", "bundle_directory", "temp_directory", "authorization", "manifest_sha256",
            }
            assert request["mode"] == "ADMIT_PREDICTIONS" and request["authorization"] is None
            require_scratch(request["temp_directory"])
            if scenario == "before-python":
                mutate()
        else:
            output = require_scratch(message["output_directory"])
            mark("CONTINUATION")
        return message

    def read_rows(path, *args, **kwargs):
        yield from jsonl(path, *args, **kwargs)
        if scenario == "during-python" and Path(path).name == "camera_0361-000.jsonl":
            # The index has consumed this shard; the final reconciliation must catch the change.
            mutate()
            mark("MUTATED_DURING_ADMISSION")

    def send_response(response):
        nonlocal admitted
        if response["status"] == "PREDICTIONS_ADMITTED":
            mark("ADMITTED")
            admitted = True
            if scenario == "after":
                mutate()
            if scenario in {"timeout", "neighbor"}:
                directory = require_scratch(request["temp_directory"])
                assert list(directory.glob("*.sqlite"))
                marker = work / f"{scenario}.ready"
                marker.write_text(str(directory), encoding="utf8")
                if scenario == "timeout":
                    time.sleep(25)
                else:
                    end = time.monotonic() + 25
                    while not (work / "neighbor.release").exists() and time.monotonic() < end:
                        time.sleep(.025)
                    assert (work / "neighbor.release").exists()
        if response["status"] == "EVALUATION_PREPARED":
            if scenario in {"eligible", "gt-one", "gt-both", "pred-one", "pred-both",
                            "bad-hash", "semantic", "scalar-order"}:
                tamper_report(output, response, scenario)
            mark("PREPARED")
        send(response)

    with patch.object(worker, "receive", receive_request), patch.object(worker, "send", send_response), \
            patch.object(authority, "jsonl", read_rows):
        return worker.main()


if __name__ == "__main__":
    assert "SMARTSTORE_NVIDIA_DETECTION_EXECUTION" not in os.environ
    mode, directory, *args = sys.argv[1:]
    case = require_scratch(directory)
    check_budget()
    if mode == "fixture":
        print(json.dumps(create_fixture(case)))
    elif mode == "semantic":
        report = read(require_scratch(args[0]))
        content = {k: v for k, v in report.items()
                   if k not in {"semantic_sha256", "input_bundle_byte_sha256"}}
        print(sha(json_bytes(content)))
    elif mode == "worker":
        sys.exit(instrument_worker(args[0], case, Path(args[1])))
    else:
        raise SystemExit("unknown QA harness mode")

