"""Synthetic encoded-video contract checks for learned RGB preprocessing."""

import tempfile
import unittest
from pathlib import Path

import cv2
import numpy as np
from packages.retailaction_learned_video import decode, indices


class LearnedVideoTests(unittest.TestCase):
    def encoded(self, folder, count=9):
        path = Path(folder) / "source.mp4"
        writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 10, (128, 128))
        self.assertTrue(writer.isOpened(), "Synthetic MP4 encoder unavailable")
        for index in range(count):
            frame = np.zeros((128, 128, 3), dtype=np.uint8)
            frame[..., 2] = index * 20
            frame[..., 0] = 220 - index * 15
            writer.write(frame)
        writer.release()
        return path.read_bytes()

    def test_chronology_rgb_resolution_and_explicit_indices(self):
        with tempfile.TemporaryDirectory() as folder:
            pixels, selected = decode(self.encoded(folder), 9, folder)
            self.assertEqual(pixels.shape, (8, 112, 112, 3))
            self.assertEqual(pixels.dtype, np.uint8)
            self.assertEqual(selected, [0, 1, 2, 3, 5, 6, 7, 8])
            self.assertTrue(np.all(np.diff(pixels[:, 50, 50, 0].astype(int)) >= 0))
            self.assertTrue(np.all(np.diff(pixels[:, 50, 50, 2].astype(int)) <= 0))

    def test_short_and_maximal_length_sampling_without_truncation(self):
        self.assertEqual(indices(1), [0] * 8)
        self.assertEqual(indices(63)[-1], 62)
        self.assertEqual(len(indices(2)), 8)
        for value in (0, 64, True, 9.0):
            with self.assertRaises(ValueError):
                indices(value)

    def test_refuse_encoded_count_mismatch_and_cleanup(self):
        with tempfile.TemporaryDirectory() as folder:
            encoded = self.encoded(folder, 3)
            before = sorted(Path(folder).iterdir())
            for expected in (2, 4):
                with self.assertRaises(ValueError):
                    decode(encoded, expected, folder)
                self.assertEqual(sorted(Path(folder).iterdir()), before)


if __name__ == "__main__":
    unittest.main()
