"""Check the recorder's two supported containers without requiring FFmpeg in CI."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts.spatial_movie import read_recording, subtitles


class Movie(unittest.TestCase):
    def test_playwright_names_and_video_metadata(self):
        with TemporaryDirectory() as tmp:
            dest = Path(tmp).resolve()
            for prefix, codec in (("", "vp8"), ("page@", "vp9")):
                video = dest / (prefix + "1a"*16 + ".webm")
                video.write_bytes(b"fixture")
                with patch("scripts.spatial_movie.probe", return_value=(10050, 0, codec)) as probe:
                    self.assertEqual(read_recording(dest, {"recording": video.name, "duration": 10000}), (video, 10050))
                    probe.assert_called_once_with(video)
                    with self.assertRaisesRegex(ValueError, "Capture duration"):
                        read_recording(dest, {"recording": video.name, "duration": 30000})
            for key in ("../"+video.name, "other@"+video.name, video.name+".mp4"):
                with self.assertRaisesRegex(ValueError, "Recording name"):
                    read_recording(dest, {"recording": key, "duration": 10000})

    def test_caption_boundaries(self):
        rows = [dict(time=1020, title="Chọn kệ", caption="Tồn kho"),
                dict(time=3456, title="Phát lại", caption="Kệ bị che khuất")]
        sub, metadata = subtitles(rows, 5010)
        self.assertIn("0:00:00.00,0:00:03.45", sub)
        self.assertIn("START=3456\nEND=5010\ntitle=Phát lại", metadata)
        for bad in ([], rows[::-1], rows*2, [dict(rows[0], caption="a\nb")], [dict(rows[0], title="{a}")]):
            with self.assertRaises(ValueError):
                subtitles(bad, 5010)
