from copy import deepcopy

import numpy as np
import pytest

from packages.spatial_foundation import inference


def request():
    return {
        "schemaVersion": 1,
        "modelPath": "/does/not/exist/model.onnx",
        "ffmpegPath": "/does/not/exist/ffmpeg",
        "cameras": [
            {
                "id": identifier,
                "videoPath": f"/does/not/exist/{identifier}.mp4",
                "width": width,
                "height": height,
                "bytes": size,
                "sha256": digest,
                "frames": [{"index": i, "pts": i * 512} for i in range(25, 45)],
            }
            for identifier, (width, height, size, digest) in inference.CAMERA_PINS.items()
        ],
    }


def test_selects_two_exact_mono_video_windows():
    payload = request()
    assert inference.validate_request(payload) == payload["cameras"]
    assert inference.ByteTrack(inference.ByteTrackConfig(nominal_frame_rate=25)).max_time_lost == 25


@pytest.mark.parametrize(
    ("key", "value", "message"),
    [
        ("id", "SomeOtherSite", "CAMERA_SCOPE"),
        ("id", "HallWide", "CAMERA_PIN_MISMATCH"),
        ("sha256", "0" * 64, "CAMERA_PIN_MISMATCH"),
        ("bytes", True, "CAMERA_PIN_MISMATCH"),
        ("frames", [{"index": 3, "pts": 1536}, {"index": 5, "pts": 2560}], "FRAME_TIMELINE"),
        ("frames", [{"index": 3, "pts": 3}], "FRAME_TIMELINE"),
        ("frames", [{"index": 20, "pts": 10240}], "WINDOW_MISMATCH"),
        ("frames", [{"index": i, "pts": i * 512} for i in range(751)], "FRAME_LIMIT"),
    ],
)
def test_rejects_wrong_scopes_pins_and_windows(key, value, message):
    payload = request()
    payload["cameras"][0][key] = value
    with pytest.raises(ValueError, match=message):
        inference.validate_request(payload)


def test_rejects_annotations_before_resolving_paths():
    payload = request()
    payload["groundTruth"] = []
    with pytest.raises(ValueError, match="REQUEST_FIELDS"):
        inference.run(payload)


def test_digest_verification_uses_consumed_bytes(tmp_path):
    path = tmp_path / "dummy.mp4"
    path.write_bytes(b"abc")
    digest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    inference._verify_asset(path, 3, digest)
    path.write_bytes(b"bbc")
    with pytest.raises(ValueError, match="ASSET_HASH_MISMATCH"):
        inference._verify_asset(path, 3, digest)


class StubDetector:
    def infer(self, image):
        if not image[0, 0, 0]:
            return [], {}
        return [{"bounding_box": {"values": [10, 20, 60, 120]}, "score": 0.9}], {}


def test_real_tracker_marks_observed_gap_reappearance_and_termination():
    camera = deepcopy(request()["cameras"][0])
    camera["frames"] = [{"index": i, "pts": i * 512} for i in range(30)]
    frames = [np.zeros((1, 1, 3), np.uint8) for _ in camera["frames"]]
    for i in (0, 2):
        frames[i][0, 0, 0] = 1
    result = inference._frame_predictions(camera, iter(frames), StubDetector())
    observed, missing, return_frame = (result[i]["observations"][0] for i in range(3))
    assert observed["segment"] == 1 and observed["state"] == "OBSERVED"
    assert observed["xyxy"] == (10, 20, 60, 120)
    assert observed["detectionRef"] == "HallSeg:0:1"
    assert missing["state"] == "MISSING" and missing["xyxy"] is None and missing["score"] is None
    assert return_frame["id"] == observed["id"] and return_frame["segment"] == 2
    assert return_frame["detectionRef"] == "HallSeg:2:1"
    assert sum(event["state"] == "TERMINATED" for row in result for event in row["observations"]) == 1
