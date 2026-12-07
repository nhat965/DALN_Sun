"""Synthetic fixed-pool alternate probe. Frozen source stays unchanged."""

import io
import json
import time

from diagnose_ra04_video_cuda import VideoHead, torch

from packages.retailaction_model import class_weights
from packages.retailaction_research_model import clip_alpha, research_loss


def configure():
    torch.set_num_threads(2)
    torch.manual_seed(1702)
    torch.use_deterministic_algorithms(True)
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.deterministic = True
    torch.backends.cuda.matmul.allow_tf32 = False
    torch.backends.cudnn.allow_tf32 = False


def model():
    module = VideoHead()
    module.frame_encoder[-1] = torch.nn.AvgPool2d(4, stride=4)
    return module.cuda()


def report(stage, **fields):
    torch.cuda.synchronize()
    print(json.dumps({"stage": stage, **fields}), flush=True)


def main():
    configure()
    x = torch.randint(256, (2, 2, 16, 64, 64, 3), dtype=torch.uint8).cuda()
    original = VideoHead().cuda().eval()
    baseline = model().eval()
    baseline.load_state_dict(original.state_dict())
    with torch.inference_mode():
        adaptive = original(x)
        fixed = baseline(x)
    error = {key: (adaptive[key] - value).abs().max().item() for key, value in fixed.items()}
    report("forward_equivalence", asset_class="synthetic", errors=error)
    if max(error.values()) > 1e-6:
        raise RuntimeError("FP32 pooling drift")
    del original, adaptive, fixed
    clip = [{"label": "take", "start": 0.2, "end": 0.6, "spatial": {"action_cam": {
        "rank0": {"x": 0.5, "y": 0.5}, "rank1": {"x": 0.5, "y": 0.5},
    }}}]
    labels = [clip, []]
    weights, _ = class_weights(labels)
    alpha = clip_alpha(labels)
    target = torch.tensor([1.0, 0.0], device="cuda")
    initial = {key: val.detach().clone() for key, val in baseline.state_dict().items()}
    del baseline

    def train():
        candidate = model().train()
        candidate.load_state_dict(initial)
        optimizer = torch.optim.Adam(candidate.parameters(), lr=0.001)
        scaler = torch.amp.GradScaler("cuda")
        torch.cuda.reset_peak_memory_stats()
        torch.cuda.synchronize()
        start = time.perf_counter()
        losses = []
        for _ in range(2):
            optimizer.zero_grad(set_to_none=True)
            with torch.autocast("cuda", dtype=torch.float16):
                output = candidate(x)
            dtype = str(output["logits"].dtype)
            fields = {key: value.float() for key, value in output.items()}
            loss = research_loss(fields, labels, "masked_mean_pair", weights, "B", alpha)
            loss = loss + torch.nn.functional.binary_cross_entropy_with_logits(fields["presence_logits"], target)
            scaler.scale(loss).backward()
            scaler.unscale_(optimizer)
            if not torch.isfinite(loss) or not all(p.grad is not None and torch.isfinite(p.grad).all().item()
                                                    for p in candidate.parameters()):
                raise RuntimeError("Invalid gradients")
            scaler.step(optimizer)
            scaler.update()
            losses.append(loss.item())
        torch.cuda.synchronize()
        if not any((initial[key] != value).any().item() for key, value in candidate.state_dict().items()):
            raise RuntimeError("Optimizer did not update parameters")
        report("train", losses=losses, wall_s=time.perf_counter() - start, amp_dtype=dtype,
               loss_dtype=str(loss.dtype), peak_allocated=torch.cuda.max_memory_allocated(),
               peak_reserved=torch.cuda.max_memory_reserved())
        return candidate.eval(), losses

    first, losses = train()
    saved = io.BytesIO()
    torch.save(first.state_dict(), saved)
    saved.seek(0)
    second = model().eval()
    second.load_state_dict(torch.load(saved, map_location="cuda", weights_only=True))
    with torch.inference_mode():
        left, right = first(x), second(x)
    assert all(torch.equal(value, right[key]) for key, value in left.items())
    del second, left, right
    repeat, repeated_losses = train()
    exact = losses == repeated_losses and all(torch.equal(value, repeat.state_dict()[key])
                                              for key, value in first.state_dict().items())
    if not exact:
        raise RuntimeError("Training repeat mismatch")
    report("PASS", exact_same_device_restore=True, exact_repeated_training=True)


if __name__ == "__main__":
    main()
