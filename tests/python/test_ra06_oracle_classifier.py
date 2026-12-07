"""Hand-computable synthetic diagnostics; no dataset or learned result input."""

import numpy as np
import pytest
from packages.retailaction_component_diagnostics import classification_metrics, interval_indices
from packages.retailaction_oracle_classifier import balanced_steps, fit_normalizer


def test_conditional_interval_membership_repetition_and_explicit_fallback():
    selected, note = interval_indices(8, 0.25, 0.5)
    assert selected == [2, 2, 2, 2, 3, 3, 3, 3]
    assert note["eligible_frames"] == 2
    assert not note["nearest_midpoint_fallback"]
    selected, note = interval_indices(8, 0.01, 0.02)
    assert selected == [0] * 8 and note["nearest_midpoint_fallback"]
    assert interval_indices(63, 0, 1)[0][-1] == 61  # u=1 excluded by half-open rule
    for count, start, end in ((64, 0, 1), (True, 0, 1), (8, 0.5, 0.5)):
        with pytest.raises(ValueError):
            interval_indices(count, start, end)


def test_confusion_retains_three_classes_and_precision_denominators():
    labels = np.array([0, 1, 2, 2])
    scores = np.eye(3, dtype=np.float32)[[0, 2, 2, 0]]
    result = classification_metrics(labels, scores)
    assert result["confusion_true_rows_predicted_columns"] == [[1, 0, 0], [0, 0, 1], [1, 0, 1]]
    assert result["accuracy"] == 0.5
    assert result["per_class"]["take"]["precision"] == 0.5
    assert result["per_class"]["touch"]["f1"] == 0.5
    assert result["per_class"]["put"]["f1"] == 0
    assert result["macro_f1_all_three_classes"] == pytest.approx((2 / 3 + 0.5) / 3)


def test_fit_only_normalizer_and_balanced_duplicate_exposure_are_explicit():
    fitting = np.array([[1, 2], [3, 2]], dtype=np.float32)
    mean, std = fit_normalizer(fitting)
    assert np.array_equal(mean, [2, 2])
    assert np.array_equal(std, np.array([1, 1e-5], dtype=np.float32))
    labels = np.array([0, 0, 1, 2])
    first = balanced_steps(labels, 3)
    assert np.array_equal(first, balanced_steps(labels, 3))
    for row in first:
        assert np.array_equal(np.bincount(labels[row], minlength=3), [4, 4, 4])
    assert len(set(first.ravel())) <= 4
