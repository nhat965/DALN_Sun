"""Training-only audit of frozen RetailAction loss. No optimizer or inference output."""

import itertools

import torch
from packages.retailaction_model import CLASSES, set_loss
from packages.retailaction_research_model import research_loss
from torch.nn import functional as F

RANKS = ("rank0", "rank1")


def assigned_targets(logits, intervals, points, events, view_mask=(True, True)):
    """Expose the frozen five-query assignment and present point pairs."""
    if len(events) > len(logits) or not any(view_mask):
        raise ValueError("Invalid matching inputs")
    target = torch.full((len(logits),), 3, device=logits.device, dtype=torch.long)
    spans = logits.new_tensor([[event["start"], event["end"]] for event in events]).reshape(-1, 2)
    if not events:
        return target, (), spans, []
    classes = target.new_tensor([CLASSES.index(event["label"]) for event in events])
    if not bool((classes < 3).all()):
        raise ValueError("Null is an unmatched query target, not a source event")
    costs = -logits.log_softmax(-1)[:, classes]
    costs = costs + 2 * (intervals[:, None] - spans[None]).abs().sum(-1)
    contact_targets = []
    for event in events:
        # Deliberately preserve legacy semantics so schema gaps are visible.
        camera = event.get("spatial", {}).get("action_cam", {})
        targets = []
        for rank, name in enumerate(RANKS):
            if view_mask[rank] and camera.get(name) is not None:
                point = camera[name]
                xy = logits.new_tensor([point["x"], point["y"]])
                if not bool((torch.isfinite(xy) & (xy >= 0) & (xy <= 1)).all()):
                    raise ValueError("Invalid contact target")
                targets.append((rank, xy))
        contact_targets.append(targets)
    for column, targets in enumerate(contact_targets):
        if targets:
            costs[:, column] += torch.stack(
                [(points[:, rank] - xy).abs().mean(-1) for rank, xy in targets]
            ).mean(0)
    candidates = tuple(itertools.permutations(range(len(logits)), len(events)))
    choice = min(
        candidates,
        key=lambda candidate: float(costs.detach()[list(candidate), range(len(events))].sum()),
    )
    target[list(choice)] = classes
    return target, choice, spans, contact_targets


def loss_components(output, labels, weights, alpha, presence_pos_weight, availability=None):
    """Decompose the original mean, including the exact per-clip CE denominator."""
    ce_parts, span_parts, point_parts, assignment_rows = [], [], [], []
    logit_batch = output["logits"]
    if len(labels) != len(logit_batch):
        raise ValueError("Batch labels do not match outputs")
    for index, events in enumerate(labels):
        logits, spans = logit_batch[index], output["intervals"][index]
        points = output["points"][index].reshape(-1, 2, 2)
        mask = (True, True) if availability is None else availability[index]
        target, query, gt_spans, gt_points = assigned_targets(logits, spans, points, events, mask)
        per_query = F.cross_entropy(logits, target, weight=weights, reduction="none")
        denominator = weights[target].sum()
        ce_parts.append(
            torch.stack(
                [per_query[target == class_id].sum() / denominator for class_id in range(4)]
            )
        )
        zero = logits.sum() * 0
        span_parts.append(2 * F.l1_loss(spans[list(query)], gt_spans) if query else zero)
        xy = [
            F.l1_loss(points[query[event_index], rank], target_xy)
            for event_index, targets in enumerate(gt_points)
            for rank, target_xy in targets
        ]
        point_parts.append(torch.stack(xy).mean() if xy else zero)
        assignment_rows.append(
            {
                "event_to_query": list(query),
                "query_target_ids": target.tolist(),
                "point_pairs": len(xy),
                "ce_weight_denominator": float(denominator),
            }
        )
    ce = torch.stack(ce_parts).mean(0)
    target_clip = logit_batch.new_tensor(
        [
            [any(event["label"] == name for event in events) for name in CLASSES[:3]]
            for events in labels
        ]
    )
    probability = (1 - (1 - logit_batch.softmax(-1)[..., :3]).prod(1)).clamp(1e-6, 1 - 1e-6)
    pt = torch.where(target_clip.bool(), probability, 1 - probability)
    alpha_term = torch.where(target_clip.bool(), alpha, 1 - alpha)
    focal_grid = (
        alpha_term
        * (1 - pt).square()
        * F.binary_cross_entropy(probability, target_clip, reduction="none")
    )
    presence = F.binary_cross_entropy_with_logits(
        output["presence_logits"],
        logit_batch.new_tensor([bool(events) for events in labels]),
        pos_weight=logit_batch.new_tensor(presence_pos_weight),
    )
    terms = {
        "event_ce": ce.sum(),
        "temporal": torch.stack(span_parts).mean(),
        "contact": torch.stack(point_parts).mean(),
        "focal": focal_grid.mean(),
        "presence": presence,
    }
    per_class = {f"event_ce_{name}": ce[i] for i, name in enumerate(CLASSES)}
    per_class.update(
        {
            f"focal_{name}_{sign}": (focal_grid[:, i] * mask).sum() / focal_grid.numel()
            for i, name in enumerate(CLASSES[:3])
            for sign, mask in (("positive", target_clip[:, i]), ("negative", 1 - target_clip[:, i]))
        }
    )
    reference_base = set_loss(output, labels, "masked_mean_pair", weights, availability)
    reference_total = (
        research_loss(output, labels, "masked_mean_pair", weights, "B", alpha, availability)
        + presence
    )
    torch.testing.assert_close(
        terms["event_ce"] + terms["temporal"] + terms["contact"], reference_base
    )
    torch.testing.assert_close(sum(terms.values()), reference_total)
    return terms, per_class, assignment_rows, reference_total


def gradient_receipt(model, losses):
    """Return norms/cosines on the same parameter coordinates without updating state."""
    parameters = tuple(
        (name, parameter) for name, parameter in model.named_parameters() if parameter.requires_grad
    )
    vectors = {}
    groups = {"shared": [], "event_classifier": [], "contact": [], "presence": []}
    for i, (name, _) in enumerate(parameters):
        prefix = name.split(".", 1)[0]
        group = {"events": "event_classifier", "contact": "contact", "presence": "presence"}.get(
            prefix, "shared"
        )
        groups[group].append(i)
    for channel, loss in losses.items():
        gradients = torch.autograd.grad(
            loss, [param for _, param in parameters], allow_unused=True, retain_graph=True
        )
        vectors[channel] = [
            (torch.zeros_like(param) if gradient is None else gradient.detach())
            .reshape(-1)
            .double()
            for gradient, (_, param) in zip(gradients, parameters, strict=True)
        ]
    norms = {}
    cosines = {}
    for name, indices in groups.items():
        flat = {key: torch.cat([values[i] for i in indices]) for key, values in vectors.items()}
        magnitudes = {key: float(values.norm()) for key, values in flat.items()}
        norms[name] = magnitudes
        cosines[name] = {
            f"{left}__{right}": float(
                flat[left].dot(flat[right]) / (magnitudes[left] * magnitudes[right])
            )
            if magnitudes[left] and magnitudes[right]
            else None
            for left, right in itertools.combinations(flat, 2)
        }
    return {"norms": norms, "cosines": cosines}
