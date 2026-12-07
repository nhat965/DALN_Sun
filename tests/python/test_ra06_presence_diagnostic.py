"""Synthetic fixture checks for D2 holdout-independent arithmetic."""

import numpy as np
import pytest
from packages.retailaction_presence_diagnostic import (
    bootstrap_auc,
    fit_scaler,
    fixed_metrics,
    roc_auc,
    threshold_curve,
)


def test_auc_credits_ties_half():
    assert roc_auc([0.1, 0.5, 0.5, 0.9], [0, 1, 0, 1]) == 0.875
    assert roc_auc([0.5, 0.5], [1, 0]) == 0.5
    assert roc_auc([0.1, 0.9], [1, 0]) == 0
    assert roc_auc([0.1, 0.9], [0, 1]) == 1


def test_fixed_threshold_is_inclusive():
    scores = [0.49, 0.50, 0.51, 0.10]
    labels = [1, 1, 0, 0]
    out = fixed_metrics(scores, labels)
    assert (out["tp"], out["tn"], out["fp"], out["fn"]) == (1, 1, 1, 1)
    assert out["balanced_accuracy"] == out["precision"] == out["f1"] == 0.5


def test_curve_includes_all_ties_without_artificial_order():
    curve = threshold_curve([0.5, 0.5, 0.2, 0.8], [0, 1, 1, 0])
    assert [row["threshold_inclusive"] for row in curve] == [0.8, 0.5, 0.2]
    assert [(row["tp"], row["fp"]) for row in curve] == [(0, 1), (1, 2), (2, 2)]


def test_scaler_separates_fitting_per_dimension_and_floors_constant():
    fitting = np.ones((2, 386), dtype=np.float32)
    fitting[:, 0] = [0, 4]
    mean, scale = fit_scaler(fitting)
    assert mean[0] == scale[0] == 2
    assert mean[1] == 1 and scale[1] == np.float32(1e-5)
    np.testing.assert_array_equal(((fitting - mean) / scale)[:, 0], [-1, 1])


def test_auc_bootstrap_is_deterministic_and_reports_missing_support():
    first = bootstrap_auc([0.8, 0.9, 0.2, 0.1], [1, 1, 0, 0], replicates=50)
    assert first == bootstrap_auc([0.8, 0.9, 0.2, 0.1], [1, 1, 0, 0], replicates=50)
    assert first["percentile95"] == [1, 1]
    assert roc_auc([0.5, 0.9], [1, 1]) is None
    assert bootstrap_auc([0.5, 0.9], [1, 1], replicates=10)["valid_replicates"] == 0


def test_nonfinite_scores_fail():
    with pytest.raises(ValueError, match="Invalid binary"):
        roc_auc([0.1, np.nan], [0, 1])
