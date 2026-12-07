"""Controlled fitting-only CUDA backend comparison. Run only under the GPU lease."""

import argparse
import faulthandler
import hashlib
import json
import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path("D:/Đồ án liên ngành")
PYTHON = Path("D:/SmartStore_Envs/ra-gpu/Scripts/python.exe")
REPORT = ROOT / "reports/generated/ra-05-retailaction"
PROFILES = {
    "baseline": {"cudnn": True, "cudnn_tf32": False},
    "tf32": {"cudnn": True, "cudnn_tf32": True},
    "no-cudnn": {"cudnn": False, "cudnn_tf32": False},
}


def source_sha():
    with Path(__file__).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def worker(profile, pin, target):
    sys.path.insert(0, str(ROOT / "scripts"))
    from diagnose_ra05_gpu_worker import host_memory

    limits = {"parent_max": 3 * 1024**3}

    def log(stage, *, torch=None, sync=False, **fields):
        if torch is not None and sync:
            torch.cuda.synchronize()
        host = host_memory()
        gpu = {}
        if torch is not None and torch.cuda.is_initialized():
            free, total = torch.cuda.mem_get_info()
            gpu = {"allocated": torch.cuda.memory_allocated(), "reserved": torch.cuda.memory_reserved(),
                   "peak_allocated": torch.cuda.max_memory_allocated(),
                   "peak_reserved": torch.cuda.max_memory_reserved(), "free": free, "total": total}
        print(json.dumps({"stage": stage, "host": host, "cuda": gpu, **fields}), flush=True)
        if host["peak_working"] > limits["parent_max"]:
            raise RuntimeError("PARENT_RAM_3GIB_BUDGET")
        if "commit_min" in limits and host["commit_limit"] - host["commit"] < limits["commit_min"]:
            raise RuntimeError("HOST_COMMIT_HEADROOM_GUARD")
        if gpu and "vram_max" in limits and gpu["peak_reserved"] > limits["vram_max"]:
            raise RuntimeError("RESERVED_VRAM_BUDGET")

    log("before_torch_import", pid=os.getpid(), python=sys.executable, profile=profile,
        probe_sha256=source_sha(), diagnostic_only=True)
    import train_ra05_learned as run

    np, torch, nn = run.np, run.torch, run.nn
    log("after_torch_import", torch_version=torch.__version__, torch_module=torch.__file__)
    registry = run.verified(REPORT, pin)
    limits.update(commit_min=registry["resources"]["minimum_host_commit_headroom_bytes"],
                  vram_max=registry["resources"]["reserved_vram_bytes"])
    options = PROFILES[profile]
    run.configure(1702)
    torch.backends.cudnn.enabled = options["cudnn"]
    torch.backends.cudnn.allow_tf32 = options["cudnn_tf32"]
    log("cuda_init_before", registry_sha256=pin, backend=options, matmul_tf32=False, batch=1, amp=False,
        deterministic=torch.are_deterministic_algorithms_enabled(), workers=0)
    torch.cuda.init()
    log("cuda_init_after", torch=torch, sync=True, device=torch.cuda.get_device_name())
    array, lookup = run.context(REPORT, registry)
    ids = run.read(REPORT / "TRAINING_DATA_MANIFESTS/SANITY8.json")["sample_ids"]
    if len(ids) != 8 or len(set(ids)) != 8:
        raise ValueError("Unexpected fitting smoke cohort")
    positions = np.array([lookup[("train", sid)] for sid in ids])
    labels = run.labels_for(ids)
    model = run.VideoEventModel("L1")
    log("model_to_before", torch=torch, sample_ids=ids, asset_class="real", split="train", shape=[1, 2, 8, 112, 112, 3])
    model = model.to("cuda")
    torch.cuda.reset_peak_memory_stats()
    initial_state_sha = run.state_digest(model)
    log("model_to_after", torch=torch, sync=True, state_sha256=initial_state_sha)
    log("initial_inference_before", torch=torch)
    initial, _ = run.infer(model, array, positions, 1, registry)
    log("initial_inference_after", torch=torch, sync=True)
    run.training_summary(initial, labels)
    weights, _ = run.class_weights(labels)
    alpha = run.clip_alpha(labels)
    truth = np.array([bool(label) for label in labels], dtype=np.float32)
    positive_count = int(truth.sum())
    pos_weight = torch.tensor((len(ids) - positive_count) / positive_count, device="cuda")
    optimizer = torch.optim.Adam(model.parameters(), lr=registry["sanity"]["lr"])
    rng = np.random.default_rng(1702)
    start = time.perf_counter()
    losses = []
    for epoch in range(4):
        model.train()
        for index in rng.permutation(len(ids)):
            step = len(losses) + 1
            optimizer.zero_grad(set_to_none=True)
            log("forward_before", torch=torch, step=step, sample_id=ids[index])
            rgb = torch.from_numpy(np.array(array[positions[index:index + 1]], copy=True)).to("cuda")
            output = model(rgb)
            log("forward_after", torch=torch, sync=True, step=step, dtype=str(output["logits"].dtype))
            loss = run.research_loss(output, [labels[index]], "masked_mean_pair", weights, "B", alpha)
            loss = loss + nn.functional.binary_cross_entropy_with_logits(
                output["presence_logits"], torch.tensor(truth[index:index + 1], device="cuda"), pos_weight=pos_weight,
            )
            if not torch.isfinite(loss):
                raise RuntimeError("NONFINITE_LOSS")
            log("backward_before", torch=torch, step=step)
            loss.backward()
            log("backward_after", torch=torch, sync=True, step=step)
            gradients = [p.grad for p in model.parameters() if p.grad is not None]
            if not gradients or not all(torch.isfinite(gradient).all() for gradient in gradients):
                raise RuntimeError("NONFINITE_GRADIENT")
            optimizer.step()
            losses.append(loss.item())
            log("optimizer_after", torch=torch, sync=True, epoch=epoch + 1, step=step, loss=losses[-1])
    final_state_sha = run.state_digest(model)
    if final_state_sha == initial_state_sha:
        raise RuntimeError("OPTIMIZER_DID_NOT_UPDATE_MODEL")
    checkpoint = target / "diagnostic-model.pt"
    log("checkpoint_before", torch=torch, sync=True)
    metadata = {
        "diagnostic_only": True, "held_out_benchmark": False, "split": "train", "sample_ids": ids,
        "profile": options, "registry_sha256": pin, "probe_sha256": source_sha(),
    }
    saved_sha = run.save_checkpoint(checkpoint, model, metadata)
    expected, _ = run.infer(model, array, positions, 1, registry)
    loaded, checkpoint_payload = run.load_checkpoint(checkpoint, saved_sha, "cuda")
    if checkpoint_payload["metadata"] != metadata or run.state_digest(loaded) != final_state_sha:
        raise RuntimeError("DIAGNOSTIC_CHECKPOINT_METADATA_OR_STATE_DRIFT")
    actual, _ = run.infer(loaded, array, positions, 1, registry)
    if not all(np.array_equal(value, actual[key]) for key, value in expected.items()):
        raise RuntimeError("DIAGNOSTIC_CHECKPOINT_INFERENCE_NOT_EXACT")
    log("PASS", torch=torch, sync=True, updates=len(losses), final_state_sha256=final_state_sha,
        checkpoint_sha256=saved_sha, checkpoint_file=checkpoint.name, checkpoint_inference_exact=True,
        checkpoint_inference_scope="train/SANITY8", diagnostic_only=True, held_out_benchmark=False,
        wall_s=time.perf_counter() - start)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--registry-sha", required=True)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--pair", choices=("tf32", "cudnn"), default="tf32")
    parser.add_argument("--worker", choices=PROFILES, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if Path(sys.executable).resolve() != PYTHON.resolve():
        parser.error("Use the locked isolated GPU Python")
    if args.worker:
        faulthandler.enable()
        worker(args.worker, args.registry_sha, args.out)
        return 0
    args.out.mkdir(parents=True, exist_ok=False)
    env = os.environ | {"PYTHONFAULTHANDLER": "1", "PYTHONIOENCODING": "utf-8"}
    profiles = ("baseline", "tf32" if args.pair == "tf32" else "no-cudnn")
    with (args.out / "profile-config.json").open("x", encoding="utf-8") as stream:
        json.dump({
            "asset_class": "synthetic", "diagnostic_only": True, "held_out_benchmark": False,
            "profiles": {profile: PROFILES[profile] for profile in profiles}, "registry_sha256": args.registry_sha,
            "probe_sha256": source_sha(), "dtype": "FP32", "batch": 1, "updates": 32,
            "matmul_tf32": False, "deterministic": True, "seed": 1702, "training_scope": "train/SANITY8",
        }, stream, indent=2)
    rows = []
    for profile in profiles:
        target = args.out / profile
        target.mkdir()
        argv = [str(PYTHON), "-B", "-u", "-X", "faulthandler", str(Path(__file__).resolve()),
                "--registry-sha", args.registry_sha, "--out", str(target), "--worker", profile]
        start = time.perf_counter()
        with (target / "stdout.jsonl").open("xb") as stdout, (target / "stderr.log").open("xb") as stderr:
            proc = subprocess.Popen(argv, cwd=ROOT, stdout=stdout, stderr=stderr, env=env)
            try:
                code = proc.wait(timeout=180)
            except subprocess.TimeoutExpired:
                proc.kill()
                code = proc.wait()
        row = {"profile": profile, "pid": proc.pid, "exit_code": code,
               "exit_hex": f"0x{code & 0xFFFFFFFF:08X}", "wall_s": time.perf_counter() - start,
               "args": argv, "stdout": f"{profile}/stdout.jsonl", "stderr": f"{profile}/stderr.log"}
        rows.append(row)
        print(json.dumps(row), flush=True)
    with (args.out / "summary.json").open("x", encoding="utf-8") as stream:
        json.dump(rows, stream, indent=2)
    return 0 if all(row["exit_code"] == 0 for row in rows) else 1


if __name__ == "__main__":
    sys.exit(main())
