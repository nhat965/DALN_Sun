"""Synthetic checks of the historical mapping, assignment and loss reductions."""

import hashlib
import json
import math

import pytest
import torch
from packages.retailaction_diagnostic_audit import assigned_targets, loss_components
from packages.retailaction_events.contract import ARCHIVES, CLASSES, REVISION, annotation_events
from packages.retailaction_model import CLASSES as QUERY_CLASSES
from packages.retailaction_model import prediction_records, set_loss


def event(name, start, end, spatial=None):
    return {"label": name, "start": start, "end": end, "spatial": spatial or {}}


def sample():
    return {
        "logits": torch.zeros(1, 5, 4, requires_grad=True),
        "intervals": torch.tensor(
            [[[0.75, 1.0], [0.0, 0.25], [0.25, 0.5], [0.5, 0.75], [0.0, 1.0]]],
            requires_grad=True,
        ),
        "points": torch.zeros(1, 5, 4, requires_grad=True),
        "presence_logits": torch.zeros(1, requires_grad=True),
    }


def test_exact_multi_event_assignment_and_weighted_focal_reduction():
    output = sample()
    labels = [[event("touch", 0.25, 0.5), event("take", 0.0, 0.25), event("put", 0.75, 1.0)]]
    weights = torch.tensor([1.0, 2.0, 3.0, 4.0])
    alpha = torch.tensor([0.25, 0.5, 0.75])
    losses, classes, assignments, reference = loss_components(output, labels, weights, alpha, 2.0)
    assert QUERY_CLASSES == (*CLASSES, "null") == ("take", "put", "touch", "null")
    assert assignments == [
        {
            "event_to_query": [2, 1, 0],
            "query_target_ids": [1, 0, 2, 3, 3],
            "point_pairs": 0,
            "ce_weight_denominator": 14.0,
        }
    ]
    assert float(losses["event_ce"].detach()) == pytest.approx(math.log(4))
    assert float(classes["event_ce_touch"].detach()) == pytest.approx(math.log(4) * 3 / 14)
    assert float(classes["event_ce_null"].detach()) == pytest.approx(math.log(4) * 8 / 14)
    probability = 1 - 0.75**5
    expected_focal = 0.5 * (1 - probability) ** 2 * -math.log(probability)
    assert float(losses["focal"].detach()) == pytest.approx(expected_focal)
    assert float(reference.detach()) == pytest.approx(math.log(4) * 2 + expected_focal)
    event_gradient = torch.autograd.grad(losses["event_ce"], output["logits"], retain_graph=True)[0]
    assert float(event_gradient[0, 2, 2]) == pytest.approx(-0.75 * 3 / 14)
    focal_gradient = torch.autograd.grad(classes["focal_touch_positive"], output["logits"])[0]
    derivative = (
        0.75
        / 3
        * (2 * (1 - probability) * math.log(probability) - (1 - probability) ** 2 / probability)
    )
    assert float(focal_gradient[0, 0, 2]) == pytest.approx(derivative * 0.75**4 * 0.25 * 0.75)


def test_contact_rank_mask_changes_matching():
    logits = torch.zeros(5, 4)
    spans = torch.tensor([[0.0, 1.0]] * 5)
    points = torch.full((5, 2, 2), 0.5)
    points[0, 0], points[1, 1] = torch.ones(2), torch.ones(2)
    point = {"x": 1.0, "y": 1.0}
    labels = [event("touch", 0.0, 1.0, {"action_cam": {"rank0": point, "rank1": point}})]
    assert assigned_targets(logits, spans, points, labels, (True, True))[1] == (0,)
    assert assigned_targets(logits, spans, points, labels, (False, True))[1] == (1,)


def test_explicit_null_is_an_annotation_training_boundary_gap():
    annotation = event("touch", 0.25, 0.5)
    annotation["spatial"] = None
    raw = json.dumps({"content": {"labels": {"action": [annotation]}}}).encode()
    lineage = {
        "metadata_sha256": hashlib.sha256(raw).hexdigest(),
        "archive_sha256": ARCHIVES["train"],
        "member_path": "train/000001/metadata.json",
    }
    scope = {
        "dataset": {"id": "RetailAction", "revision": REVISION, "split": "train"},
        "sample_id": "000001",
    }
    records = annotation_events(raw, scope, lineage)
    assert records[0]["action_class"] == "touch"
    assert records[0]["contacts"]["rank0"]["state"] == "MISSING"
    with pytest.raises(AttributeError, match="get"):
        set_loss(sample(), [[annotation]], "masked_mean_pair", torch.ones(4))


def test_predictions_keep_class_order_and_suppress_null():
    output = sample()
    output["logits"] = 8 * torch.eye(4)[[0, 1, 2, 3, 3]][None, :, :]
    arrays = {key: value.detach().numpy() for key, value in output.items()}
    reference = {
        "revision": "synthetic-ra06-fixture",
        "checkpoint_sha256": "a" * 64,
        "preprocess_sha256": "b" * 64,
        "output_capabilities": ["ACTION_CLASS", "TEMPORAL_INTERVAL", "CONTACT_POINTS"],
    }
    rows, _ = prediction_records(arrays, ["000001"], "masked_mean_pair", reference, 0.3)
    assert [row["action_class"] for row in rows] == ["take", "put", "touch"]
    assert [row["event_id"] for row in rows] == ["query-0", "query-1", "query-2"]
