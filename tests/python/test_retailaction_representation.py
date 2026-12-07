"""Synthetic fixtures for chronological RGB and directional features."""

import numpy as np
import pytest

from packages import retailaction_representation as representation


@pytest.mark.parametrize("length", [9, 32, 63])
def test_ordered_sampling_keeps_endpoints(length):
    values = np.arange(length, dtype=np.uint8)
    frames = np.broadcast_to(values[:, None, None, None], (length, 64, 64, 3))
    selected, indices = representation.select_chronology(frames)
    assert indices == np.linspace(0, length - 1, 16).round().astype(int).tolist()
    assert indices[0] == 0 and indices[-1] == length - 1
    np.testing.assert_array_equal(selected[:, 0, 0, 0], indices)


def test_signed_lags_keep_direction_and_zero_padding():
    values = np.arange(16, dtype=np.uint8) * 16
    frames = np.broadcast_to(values[:, None, None, None], (16, 64, 64, 3))
    forward = representation.directional_grid(frames).reshape(6, 16, 2, 2, 3)
    reverse = representation.directional_grid(frames[::-1]).reshape(forward.shape)
    assert forward.dtype == np.float32
    assert not forward[2, 0].any() and not forward[3, :2].any()
    assert (forward[2, 1:] > 0).all() and (reverse[2, 1:] < 0).all()
    assert (forward[3, 2:] > 0).all() and (reverse[3, 2:] < 0).all()
    np.testing.assert_allclose(forward[4:], reverse[4:], atol=1e-5)


def test_pixel_motion_distinguishes_equal_means():
    frames = np.zeros((16, 64, 64, 3), np.uint8)
    frames[::2, ::2] = 255
    frames[1::2, 1::2] = 255
    groups = representation.directional_grid(frames).reshape(6, 16, 2, 2, 3)
    assert not groups[4].any()
    assert not groups[5, 0].any()
    np.testing.assert_array_equal(groups[5, 1:], 1)


@pytest.mark.parametrize("actual, expected", [(8, 9), (10, 9)])
def test_decode_frame_count_mismatch_fails_and_releases(tmp_path, monkeypatch, actual, expected):
    class Capture:
        released = False
        seen = 0

        def read(self):
            self.seen += 1
            return self.seen <= actual, np.zeros((64, 64, 3), dtype=np.uint8)

        def release(self):
            self.released = True

    capture = Capture()
    monkeypatch.setattr(representation.cv2, "VideoCapture", lambda path: capture)
    with pytest.raises(ValueError, match="frame count"):
        representation.decode_chronology(b"synthetic fixture", expected, tmp_path)
    assert capture.released
    assert not list(tmp_path.iterdir())


def test_missing_and_oversized_chronology_rejected():
    for length in (0, 64):
        with pytest.raises(ValueError, match="qualified bounds"):
            representation.sample_indices(length)
