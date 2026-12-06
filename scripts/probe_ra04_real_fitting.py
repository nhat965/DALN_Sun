"""Fresh-process registered eight-fitting-clip smoke. No evaluation or test access."""

import json
import sys
import time
import uuid

import run_ra04_reliability as run

np, torch, nn = run.np, run.torch, run.nn
PIN = "8929ee8f6771c60fc8601bf1d8b2f5d9249da392eee56104d3ec6543c0782223"


def mark(stage, *, sync=False, **fields):
    if sync:
        torch.cuda.synchronize()
    print(json.dumps({"stage": stage, **fields}), flush=True)


def main():
    start = time.perf_counter()
    mark("verify_before", pin=PIN)
    registry = run.verified(run.REPORT, PIN)
    mark("context_before")
    _, arrays, ids, positions, labels = run.context(run.REPORT, registry)
    selected = []
    for category in ["touch", "put", "take", "none"]:
        selected.extend([
            idx for idx, events in enumerate(labels)
            if (not events if category == "none" else any(e["label"] == category for e in events))
            and idx not in selected
        ][:2])
    assert len(selected) == 8
    selected = np.array(selected)
    fit_labels = [labels[idx] for idx in selected]
    fit_positions = positions["fitting"][selected]
    mark("context_after", asset_class="real", split="train", purpose="fitting smoke",
         sample_ids=[ids["fitting"][idx] for idx in selected])
    run.configure(1702)
    model = run.make("video")
    assert isinstance(model.frame_encoder[-1], nn.AvgPool2d)
    weights, _ = run.class_weights(fit_labels)
    alpha = run.clip_alpha(fit_labels)
    truth = np.array([bool(events) for events in fit_labels], dtype=np.float32)
    positive_weight = int((truth == 0).sum()) / int((truth == 1).sum())
    mark("model_to_before", deterministic=torch.are_deterministic_algorithms_enabled())
    model = model.to("cuda")
    mark("model_to_after", sync=True, free_total_bytes=list(torch.cuda.mem_get_info()))
    torch.cuda.reset_peak_memory_stats()
    settings = registry["training"]
    batch = settings["video_batch_size"]
    accumulation = settings["video_accumulation"]
    optimizer = torch.optim.Adam(model.parameters(), lr=settings["video_lr"])
    scaler = torch.amp.GradScaler("cuda")
    rng = np.random.default_rng(1702)
    for epoch in range(2):
        order = rng.permutation(len(selected))
        optimizer.zero_grad(set_to_none=True)
        batches = list(range(0, len(order), batch))
        for step, offset in enumerate(batches):
            local = order[offset : offset + batch]
            marker = {"epoch": epoch + 1, "step": step + 1}
            mark("read_batch_before", **marker)
            raw = arrays["rgb16.npy"][fit_positions[local]]
            mark("gpu_copy_before", shape=list(raw.shape), **marker)
            x = torch.from_numpy(np.array(raw, copy=True)).to("cuda")
            mark("gpu_copy_after", sync=True, **marker)
            mark("forward_before", **marker)
            with torch.autocast("cuda", dtype=torch.float16):
                output = model(x)
            mark("forward_after", sync=True, **marker)
            mark("loss_before", **marker)
            output = {key: value.float() for key, value in output.items()}
            with torch.autocast("cuda", enabled=False):
                loss = run.research_loss(output, [fit_labels[int(i)] for i in local],
                                         "masked_mean_pair", weights, "B", alpha)
                loss = loss + nn.functional.binary_cross_entropy_with_logits(
                    output["presence_logits"], torch.as_tensor(truth[local], device="cuda"),
                    pos_weight=torch.tensor(positive_weight, device="cuda"),
                )
            mark("loss_after", sync=True, loss=loss.item(), **marker)
            if not torch.isfinite(loss):
                raise RuntimeError("NONFINITE_LOSS")
            group_start = (step // accumulation) * accumulation
            group_size = min(accumulation, len(batches) - group_start)
            mark("backward_before", **marker)
            scaler.scale(loss / group_size).backward()
            mark("backward_after", sync=True, **marker)
            if (step + 1) % accumulation == 0 or step + 1 == len(batches):
                mark("optimizer_before", **marker)
                scaler.unscale_(optimizer)
                gradients = [p.grad for p in model.parameters() if p.grad is not None]
                if not gradients or not all(torch.isfinite(g).all() for g in gradients):
                    raise RuntimeError("NONFINITE_GRADIENT")
                scaler.step(optimizer)
                scaler.update()
                optimizer.zero_grad(set_to_none=True)
                mark("optimizer_after", sync=True, **marker)
            if torch.cuda.max_memory_reserved() > registry["resources"]["max_vram_reserved_bytes"]:
                raise RuntimeError("VRAM_BUDGET")
    target = run.REPORT / "EVIDENCE" / f"f3-real-fitting-{uuid.uuid4().hex[:8]}"
    target.mkdir()
    checkpoint = target / "model.pt"
    mark("checkpoint_before")
    digest = run.save(checkpoint, model, "video", {"registry_sha256": PIN, "scope": "fitting-smoke-only"})
    mark("checkpoint_after", sync=True, checkpoint_sha256=digest)
    before, _ = run.infer(model, "video", arrays["rgb16.npy"], fit_positions)
    restored, _ = run.load(checkpoint, digest, "cuda")
    after, _ = run.infer(restored, "video", arrays["rgb16.npy"], fit_positions)
    if not all(np.array_equal(value, after[key]) for key, value in before.items()):
        raise RuntimeError("CHECKPOINT_REPLAY_NOT_EXACT")
    mark("PASS", wall_s=time.perf_counter() - start, peak_allocated=torch.cuda.max_memory_allocated(),
         peak_reserved=torch.cuda.max_memory_reserved(), checkpoint_replay_exact=True, output=str(target))


if __name__ == "__main__":
    sys.exit(main())
