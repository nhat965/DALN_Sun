"""Synthetic fixture checks against the registered RA-05 worker gates."""

import json

import pytest

from scripts import train_ra05_learned as runner


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf-8")


@pytest.fixture
def cpu_schedule(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "DEVICE", "cpu")
    monkeypatch.setattr(runner.os, "walk", lambda *args, **kwargs: iter(()))
    registry = {
        "families": {"L1_S1": {"kind": "L1"}, "L1_S2": {"kind": "L1"}},
        "cache_manifest_sha256": "fixture-cache",
        "source_hashes": {"fixture": "synthetic"},
        "resources": {"matrix_seconds": 100, "disk_bytes": 100},
    }
    registry_path = tmp_path / "EXPERIMENT_REGISTRY.json"
    write(registry_path, registry)
    ids = [f"fixture-{index}" for index in range(8)]
    write(tmp_path / "TRAINING_DATA_MANIFESTS/SANITY8.json", {"sample_ids": ids})
    for scope in ("ACTUAL_CPU_SMOKE", "ACTUAL_CPU_SMOKE_BATCH2", "LEARNING_SANITY_CPU"):
        path = tmp_path / scope / "l1-s1-s1702"
        path.mkdir(parents=True)
        checkpoint = path / "model.pt"
        checkpoint.write_bytes(b"fixture checkpoint")
        write(
            path / "result.json",
            {
                "status": "PASS",
                "checkpoint_exact": True,
                "parameter_max_delta": 1.0,
                "kind": "L1",
                "seed": 1702,
                "metadata": {
                    "fitting_ids": ids,
                    "registry_sha256": runner.sha(registry_path),
                    "cache_manifest_sha256": registry["cache_manifest_sha256"],
                    "source_hashes": registry["source_hashes"],
                },
                "checkpoint_sha256": runner.sha(checkpoint),
                "learning_gate_pass": True,
            },
        )
    return tmp_path, registry


def test_cpu_schedule_requires_both_receipts_and_pinned_checkpoint(cpu_schedule):
    report, registry = cpu_schedule
    runner.schedule_gate(report, registry, "L1_S1", 1702, "sanity")
    checkpoint = report / "ACTUAL_CPU_SMOKE_BATCH2/l1-s1-s1702/model.pt"
    checkpoint.write_bytes(b"changed checkpoint")
    with pytest.raises(RuntimeError, match="ACTUAL_GPU_PROFILE_GATE_CLOSED"):
        runner.schedule_gate(report, registry, "L1_S1", 1702, "sanity")
    checkpoint.with_name("result.json").unlink()
    with pytest.raises(FileNotFoundError):
        runner.schedule_gate(report, registry, "L1_S1", 1702, "sanity")


@pytest.mark.parametrize(
    ("useful", "device", "failure"),
    [
        (False, "cpu", "DEVELOPMENT_USEFULNESS_GATE_CLOSED"),
        (True, "cuda", "MIXED_DEVICE_SEED_COMPARISON_FORBIDDEN"),
        (True, "cpu", None),
    ],
)
def test_cpu_confirmation_gates(cpu_schedule, useful, device, failure):
    report, registry = cpu_schedule
    path = report / "TRAINING_RESULTS/l1-s1-s1702"
    write(path / "development-screen.json", {"useful_for_confirmation": useful})
    write(path / "result.json", {"device": device, "wall_s": 1})
    if failure is None:
        runner.schedule_gate(report, registry, "L1_S1", 1703, "train")
    else:
        with pytest.raises(RuntimeError, match=failure):
            runner.schedule_gate(report, registry, "L1_S1", 1703, "train")


def test_background_expansion_requires_winning_s1_kind(cpu_schedule):
    report, registry = cpu_schedule
    for name, objective in (("l1", 0.4), ("l2", 0.6)):
        path = report / "TRAINING_RESULTS" / f"{name}-s1-s1702"
        write(
            path / "development-screen.json",
            {"useful_for_confirmation": True, "objective": objective},
        )
        write(path / "result.json", {"wall_s": 1, "parameters_trainable": 1})
    with pytest.raises(RuntimeError, match="BACKGROUND_EXPANSION_GATE_CLOSED"):
        runner.schedule_gate(report, registry, "L1_S2", 1702, "train")


@pytest.mark.parametrize(
    ("peak", "commit", "failure"),
    [(90, 80, None), (101, 80, "PARENT_RAM_BUDGET"), (90, 91, "HOST_COMMIT_HEADROOM_GUARD")],
)
def test_cpu_resource_guard_stays_off_cuda(monkeypatch, peak, commit, failure):
    monkeypatch.setattr(runner, "DEVICE", "cpu")

    def unexpected_cuda():
        pytest.fail("CPU resource guard queried CUDA")

    monkeypatch.setattr(runner.torch.cuda, "is_initialized", unexpected_cuda)
    memory = {"peak_working": peak, "commit": commit, "commit_limit": 100}
    monkeypatch.setattr(runner, "host_memory", lambda: memory)
    registry = {
        "resources": {
            "parent_ram_bytes": 100,
            "minimum_host_commit_headroom_bytes": 10,
            "reserved_vram_bytes": 1,
        },
    }
    if failure is None:
        assert runner.resource_guard(registry) is memory
    else:
        with pytest.raises(RuntimeError, match=failure):
            runner.resource_guard(registry)
