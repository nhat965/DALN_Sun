"""Chronological RGB preprocessing and fixed RA-04 F1 representation."""

from pathlib import Path
from tempfile import NamedTemporaryFile

import cv2
import numpy as np

FRAME_COUNT = 16
SIZE = 64
VECTOR_SIZE = 1152
GROUPS = (
    "rgb_mean",
    "rgb_std",
    "signed_mean_difference_lag1",
    "signed_mean_difference_lag2",
    "absolute_mean_difference_lag1",
    "mean_absolute_pixel_rgb_difference_lag1",
)


def sample_indices(decoded_frames):
    if type(decoded_frames) is not int or not 1 <= decoded_frames <= 63:
        raise ValueError("Encoded frame count outside qualified bounds 1–63")
    return np.linspace(0, decoded_frames - 1, FRAME_COUNT).round().astype(np.intp)


def select_chronology(frames):
    if frames.dtype != np.uint8 or frames.ndim != 4 or frames.shape[1:] != (SIZE, SIZE, 3):
        raise ValueError("Expected chronological uint8 [N,64,64,3] RGB")
    indices = sample_indices(len(frames))
    return frames[indices], indices.tolist()


def directional_grid(frames):
    """Return six group-major blocks in [time, row, column, RGB] order."""
    if frames.shape != (FRAME_COUNT, SIZE, SIZE, 3) or frames.dtype != np.uint8:
        raise ValueError("Expected uint8 [16,64,64,3] RGB")
    cells = frames.astype(np.float32).reshape(FRAME_COUNT, 2, 32, 2, 32, 3) / np.float32(255)
    means = cells.mean(axis=(2, 4))
    stds = cells.std(axis=(2, 4))
    lag1 = np.zeros_like(means)
    lag2 = np.zeros_like(means)
    pixel_lag1 = np.zeros_like(means)
    lag1[1:] = means[1:] - means[:-1]
    lag2[2:] = means[2:] - means[:-2]
    pixel_lag1[1:] = np.abs(cells[1:] - cells[:-1]).mean(axis=(2, 4))
    return np.stack((means, stds, lag1, lag2, np.abs(lag1), pixel_lag1)).ravel()


def decode_chronology(encoded, expected_frames, scratch):
    """Decode one verified MP4; retain only the chronological RGB grid."""
    sample_indices(expected_frames)
    with NamedTemporaryFile(dir=scratch, suffix=".mp4", delete=False) as stream:
        path = Path(stream.name)
    try:
        path.write_bytes(encoded)
        capture = cv2.VideoCapture(str(path))
        try:
            frames = np.empty((expected_frames, SIZE, SIZE, 3), dtype=np.uint8)
            for index in range(expected_frames):
                okay, frame = capture.read()
                if not okay:
                    raise ValueError(
                        f"Decode ended before indexed frame count: {index}/{expected_frames}"
                    )
                frames[index] = cv2.cvtColor(cv2.resize(frame, (SIZE, SIZE)), cv2.COLOR_BGR2RGB)
            if capture.read()[0]:
                raise ValueError("Video exceeds indexed frame count")
            return select_chronology(frames)
        finally:
            capture.release()
    finally:
        path.unlink(missing_ok=True)
