"""Bounded chronological RGB decoding for RA-05; authored source is synthetic."""

from pathlib import Path
from tempfile import NamedTemporaryFile

import cv2
import numpy as np

FRAMES = 8
SIZE = 112
REVISION = "ra05-rgb8-112-opencv-linear-1.0"


def indices(count):
    if type(count) is not int or not 1 <= count <= 63:
        raise ValueError("EXPECTED_1_TO_63_ENCODED_FRAMES")
    return np.linspace(0, count - 1, FRAMES).round().astype(np.intp).tolist()


def decode(encoded, expected_frames, scratch):
    selected = indices(expected_frames)
    with NamedTemporaryFile(dir=scratch, suffix=".mp4", delete=False) as stream:
        path = Path(stream.name)
    capture = None
    try:
        path.write_bytes(encoded)
        capture = cv2.VideoCapture(str(path))
        frames = np.empty((expected_frames, SIZE, SIZE, 3), dtype=np.uint8)
        for index in range(expected_frames):
            okay, pixels = capture.read()
            if not okay:
                raise ValueError(f"DECODE_SHORT_{index}_OF_{expected_frames}")
            frames[index] = cv2.cvtColor(cv2.resize(pixels, (SIZE, SIZE),
                                                   interpolation=cv2.INTER_LINEAR), cv2.COLOR_BGR2RGB)
        if capture.read()[0]:
            raise ValueError("DECODE_LONGER_THAN_INDEX")
        return frames[selected], selected
    finally:
        if capture is not None:
            capture.release()
        path.unlink(missing_ok=True)
