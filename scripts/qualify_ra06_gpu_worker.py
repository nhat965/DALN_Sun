"""RA-06 bounded fitting-only CUDA worker. Run through the stability supervisor."""

import argparse
import hashlib
import json
import os
import random
import sys
from pathlib import Path

REGISTRY = "afdbe41eab5106f0b1263a5dfa8fd92a72b1cb9ff85b48c34784e9ea75604be5"
SEED = 1702


def worker(args):
    from diagnose_ra05_gpu_worker import host_memory

    torch = None
    limits = {"parent_ram_bytes": 3 * 1024**3, "minimum_host_commit_headroom_bytes": 512 * 1024**2}

    def mark(stage, **fields):
        host = host_memory()
        gpu = {}
        if torch is not None and torch.cuda.is_initialized():
            torch.cuda.synchronize()
            free, total = torch.cuda.mem_get_info()
            gpu = {"allocated": torch.cuda.memory_allocated(), "reserved": torch.cuda.memory_reserved(),
                   "peak_allocated": torch.cuda.max_memory_allocated(),
                   "peak_reserved": torch.cuda.max_memory_reserved(), "free": free, "total": total}
        print(json.dumps({"stage": stage, "pid": os.getpid(), "host": host, "cuda": gpu, **fields}), flush=True)
        if host["peak_working"] > limits["parent_ram_bytes"]:
            raise RuntimeError("WORKER_RAM_3GIB_BUDGET")
        if host["commit_limit"] - host["commit"] < limits["minimum_host_commit_headroom_bytes"]:
            raise RuntimeError("HOST_COMMIT_HEADROOM_GUARD")
        if gpu and gpu["peak_reserved"] > limits["reserved_vram_bytes"]:
            raise RuntimeError("RESERVED_VRAM_BUDGET")

    mark("before_import", python=sys.executable, profile=args.profile, config_sha256=args.config_sha,
         asset_class="real")
    import train_ra05_learned as run

    np, torch = run.np, run.torch
    mark("after_import", torch_version=torch.__version__, cuda_version=torch.version.cuda,
         torch_module=torch.__file__)
    if run.sha(args.config) != args.config_sha:
        raise ValueError("CONFIG_PIN_MISMATCH")
    config = run.read(args.config)
    for path, sha in config["source_hashes"].items():
        if run.sha(run.HERE / path) != sha:
            raise ValueError(f"RA06_SOURCE_DRIFT:{path}")
    registry = run.verified(run.REPORT, REGISTRY)
    if registry["resources"]["parent_ram_bytes"] != limits["parent_ram_bytes"]:
        raise ValueError("RAM_CAP_DRIFT")
    limits = registry["resources"]
    run.configure(SEED)
    random.seed(SEED)

    def init():
        mark("cuda_init_before")
        torch.cuda.init()
        mark("cuda_init_after", cuda_device=torch.cuda.get_device_name(), cudnn_version=torch.backends.cudnn.version())

    if args.profile == "early":
        init()
    mark("context_before")
    array, lookup = run.context(run.REPORT, registry)
    mark("context_after", cache_shape=list(array.shape), mapped_read_only=not array.flags.writeable)
    if args.profile == "late":
        init()
    sanity = run.read(run.REPORT / "TRAINING_DATA_MANIFESTS/SANITY8.json")["sample_ids"]
    fitting = set(run.read(run.REPORT / "TRAINING_DATA_MANIFESTS/S1.json")["sample_ids"])
    ids = config["cohorts"][args.cohort]
    if (not set(ids) <= fitting or len(set(ids)) != len(ids)
            or (args.cohort == "sanity8" and ids != sanity)):
        raise ValueError("FITTING_COHORT_MISMATCH")
    positions = [lookup[("train", sid)] for sid in ids]
    labels = run.labels_for(ids)
    weights, counts = run.class_weights(labels)
    alpha = run.clip_alpha(labels)
    positive = sum(bool(events) for events in labels)
    if not 0 < positive < len(ids):
        raise ValueError("FITTING_PRESENCE_SUPPORT_REQUIRED")
    input_sha = hashlib.sha256()
    for position in positions:
        input_sha.update(memoryview(array[position]))
    mark("cohort_ready", ids=ids, class_support=counts, positive=positive, negatives=len(ids)-positive,
         rgb_sha256=input_sha.hexdigest(), labels_sha256=hashlib.sha256(
             json.dumps(labels, sort_keys=True).encode()).hexdigest())
    model = run.VideoEventModel("L1").to("cuda")
    initial = run.state_digest(model)
    optimizer = torch.optim.Adam(model.parameters(), lr=registry["sanity"]["lr"])
    pos_weight = torch.tensor((len(ids) - positive) / positive, device="cuda")
    rng = np.random.default_rng(SEED)
    metadata = {"config_sha256": args.config_sha, "registry_sha256": REGISTRY, "profile": args.profile,
                "cohort": args.cohort, "seed": SEED, "split": "train", "diagnostic_only": True}
    mark("model_ready", initial_state_sha256=initial,
         parameters=sum(p.numel() for p in model.parameters()), metadata=metadata)

    def rng_state():
        return {"sampler": rng.bit_generator.state, "python": random.getstate(),
                "torch_cpu": torch.get_rng_state(), "torch_cuda": torch.cuda.get_rng_state()}

    def byte_equal(left, right):
        if type(left) is not type(right):
            return False
        if torch.is_tensor(left):
            return (left.dtype == right.dtype and left.shape == right.shape and torch.equal(
                left.cpu().contiguous().reshape(-1).view(torch.uint8),
                right.cpu().contiguous().reshape(-1).view(torch.uint8)))
        if isinstance(left, dict):
            return left.keys() == right.keys() and all(byte_equal(left[k], right[k]) for k in left)
        if isinstance(left, (tuple, list)):
            return len(left) == len(right) and all(byte_equal(a, b) for a, b in zip(left, right))
        return left == right

    def load(path, pin):
        if run.sha(path) != pin:
            raise ValueError("CHECKPOINT_SHA_MISMATCH")
        state = torch.load(path, map_location="cpu", weights_only=True)
        if state["metadata"] != metadata:
            raise ValueError("CHECKPOINT_METADATA_MISMATCH")
        return state

    def payload(epoch):
        return {"model": model.state_dict(), "optimizer": optimizer.state_dict(), "rng": rng_state(),
                "metadata": metadata, "epoch": epoch, "updates": epoch * len(ids)}

    first_epoch = 0
    if args.resume:
        state = load(args.resume, args.resume_sha)
        first_epoch = state["epoch"]
        if first_epoch != 1 or state["updates"] != len(ids):
            raise ValueError("CHECKPOINT_EPOCH_MISMATCH")
        model.load_state_dict(state["model"], strict=True)
        optimizer.load_state_dict(state["optimizer"])
        rng.bit_generator.state = state["rng"]["sampler"]
        random.setstate(state["rng"]["python"])
        torch.set_rng_state(state["rng"]["torch_cpu"])
        torch.cuda.set_rng_state(state["rng"]["torch_cuda"])
        if not byte_equal(payload(first_epoch), state):
            raise RuntimeError("CHECKPOINT_ROUNDTRIP_DRIFT")
        del state
        mark("resume_loaded", checkpoint_sha256=args.resume_sha, starting_epoch=first_epoch,
             state_sha256=run.state_digest(model))

    initial_predictions, _ = run.infer(model, array, positions[:8], 1, registry)
    run.training_summary(initial_predictions, labels[:8])
    del initial_predictions
    start_state = run.state_digest(model)
    for epoch in range(first_epoch, args.epochs):
        model.train()
        losses = []
        for index in rng.permutation(len(ids)):
            step = epoch * len(ids) + len(losses) + 1
            mark("forward_before", step=step, sample_id=ids[index])
            optimizer.zero_grad(set_to_none=True)
            rgb = torch.from_numpy(np.array(array[positions[index]:positions[index]+1], copy=True)).to("cuda")
            output = model(rgb)
            mark("forward_after", step=step, dtype=str(output["logits"].dtype))
            loss = run.research_loss(output, [labels[index]], "masked_mean_pair", weights, "B", alpha)
            truth = torch.tensor([float(bool(labels[index]))], device="cuda")
            loss = loss + run.nn.functional.binary_cross_entropy_with_logits(
                output["presence_logits"], truth, pos_weight=pos_weight)
            if not torch.isfinite(loss):
                raise RuntimeError("NONFINITE_LOSS")
            mark("backward_before", step=step)
            loss.backward()
            mark("backward_after", step=step)
            gradients = [p.grad for p in model.parameters() if p.grad is not None]
            if not gradients or not all(torch.isfinite(gradient).all() for gradient in gradients):
                raise RuntimeError("NONFINITE_OR_EMPTY_GRADIENT")
            optimizer.step()
            losses.append(loss.item())
            del rgb, output, loss, gradients
            mark("optimizer_after", step=step, loss=losses[-1], sample_id=ids[index])
        mark("epoch_complete", epoch=epoch+1, clips=len(ids), mean_loss=float(np.mean(losses)),
             state_sha256=run.state_digest(model))

    final = run.state_digest(model)
    if final == start_state:
        raise RuntimeError("OPTIMIZER_NO_PARAMETER_UPDATE")
    state = payload(args.epochs)
    checkpoint = args.out / "state.pt"
    with checkpoint.open("xb") as stream:
        torch.save(state, stream)
    sha = run.sha(checkpoint)
    reloaded = load(checkpoint, sha)
    if not byte_equal(state, reloaded):
        raise RuntimeError("SERIALIZED_STATE_DRIFT")
    expected, _ = run.infer(model, array, positions[:8], 1, registry)
    model.load_state_dict(reloaded["model"], strict=True)
    actual, _ = run.infer(model, array, positions[:8], 1, registry)
    if any(not np.array_equal(expected[key], actual[key]) for key in expected):
        raise RuntimeError("RELOAD_INFERENCE_DRIFT")
    if args.compare:
        reference = load(args.compare, args.compare_sha)
        if not byte_equal(state, reference):
            raise RuntimeError("UNINTERRUPTED_STATE_DRIFT")
    mark("PASS", updates=(args.epochs-first_epoch)*len(ids), total_updates=state["updates"],
         final_state_sha256=final, checkpoint_sha256=sha, reload_inference_exact=True,
         uninterrupted_state_exact=bool(args.compare))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--config-sha", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--profile", choices=("early", "late"), required=True)
    parser.add_argument("--cohort", choices=("sanity8", "epoch64"), required=True)
    parser.add_argument("--epochs", type=int, required=True)
    parser.add_argument("--resume", type=Path)
    parser.add_argument("--resume-sha")
    parser.add_argument("--compare", type=Path)
    parser.add_argument("--compare-sha")
    worker(parser.parse_args())
