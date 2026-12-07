from __future__ import annotations

from pathlib import Path
from typing import ClassVar

import numpy as np
import pytest

from packages.multi_camera_iterator.core import (
    FrameSelection,
    IteratorContractError,
    build_group,
    duplicate_timestamps,
    frame_identity,
    iterate_decoded_groups,
    summarize_group,
)
from packages.video_decoding.core import DecodingError


def camera(camera_id: str) -> dict:
    return {
        "camera_id": camera_id, "source_asset_id": f"video:{camera_id}",
        "canonical_asset_path": str(Path.cwd() / f"{camera_id}.mp4"), "stream_ordinal": 0,
    }


def contract(*camera_ids: str) -> dict:
    return {
        "dataset": {"dataset_id": "synthetic", "dataset_revision": "1", "site_id": "site", "scene_id": "scene", "session_id": "session"},
        "toolchain": {"ffmpeg_path": "ffmpeg"},
        "configuration": {"timeout_seconds_per_asset": 1},
        "stereo": {"layout": "side-by-side"},
        "cameras": [camera(item) for item in camera_ids],
    }


def timing(count: int, *, duplicate: bool = False, missing: bool = False) -> list[dict]:
    return [{"pts": None if missing else str(0 if duplicate else index), "best_effort_timestamp": None,
             "time_base": "1/15"} for index in range(count)]


class FakeDecoder:
    instances: ClassVar[list[FakeDecoder]] = []
    frames_by_asset: ClassVar[dict[str, list[bytes]]] = {}
    failure_asset: ClassVar[str | None] = None

    def __init__(self, *, asset_path: str, **_: object) -> None:
        self.asset_path = asset_path
        self.frames = iter(self.frames_by_asset[asset_path])
        self.closed = False
        self.__class__.instances.append(self)

    def __iter__(self) -> FakeDecoder:
        return self

    def __next__(self) -> bytes:
        if self.asset_path == self.failure_asset:
            raise DecodingError("SYNTHETIC_FAILURE", "decoder failed")
        return next(self.frames)

    def close(self) -> None:
        self.closed = True


def raw(value: int) -> bytes:
    frame = np.full((2, 4, 3), value, dtype=np.uint8)
    return frame.tobytes()


def setup_fake(dataset: dict, lengths: dict[str, int]) -> None:
    FakeDecoder.instances.clear()
    FakeDecoder.failure_asset = None
    FakeDecoder.frames_by_asset = {
        item["canonical_asset_path"]: [raw(index) for index in range(lengths[item["camera_id"]])]
        for item in dataset["cameras"]
    }


@pytest.mark.iterator_unit
def test_selection_validation_and_timestamp_semantics() -> None:
    FrameSelection(0, 3, 2).validate()
    with pytest.raises(IteratorContractError, match="greater"):
        FrameSelection(2, 2, 1).validate()
    duplicates = duplicate_timestamps(timing(2, duplicate=True))
    identity, status = frame_identity(camera("c0"), "sensor0", 0, 2, 2, timing(1, duplicate=True)[0], duplicates, 1)
    assert status == "AMBIGUOUS"
    assert identity["timestamp"]["source"] == "PRESENTATION_TIMESTAMP"
    assert identity["synchronization_status"] == "UNVERIFIED"
    missing, status = frame_identity(camera("c0"), "sensor0", 0, 2, 2, timing(1, missing=True)[0], set(), 1)
    assert missing["timestamp"] == {"status": "MISSING", "source": "UNKNOWN"}
    assert status == "METADATA_INDEX_ONLY"


@pytest.mark.iterator_unit
def test_group_ordering_is_deterministic() -> None:
    group = build_group(dataset=contract("b")["dataset"], group_index=0, source_index=0,
                        camera_observations=[{"camera_id": "b", "sensor_id": "sensor1"}, {"camera_id": "a", "sensor_id": "sensor0"}])
    assert [(item["camera_id"], item["sensor_id"]) for item in group["observations"]] == [("a", "sensor0"), ("b", "sensor1")]
    assert group["physical_synchronization"] == "UNVERIFIED"


@pytest.mark.iterator_synthetic
def test_streaming_sampling_identity_and_cleanup() -> None:
    dataset = contract("camera-b", "camera-a")
    setup_fake(dataset, {"camera-a": 5, "camera-b": 5})
    timings = {name: timing(5) for name in ("camera-a", "camera-b")}
    groups = list(iterate_decoded_groups(
        contract=dataset, timings_by_camera=timings,
        dimensions_by_camera={"camera-a": (4, 2), "camera-b": (4, 2)},
        selection=FrameSelection(1, 5, 2), decoder_factory=FakeDecoder,
    ))
    assert [group["requested_alignment_reference"]["value"] for group in groups] == [1, 3]
    assert len(groups[0]["observations"]) == 4
    assert [(item["camera_id"], item["sensor_id"]) for item in groups[0]["observations"]] == [
        ("camera-a", "sensor0"), ("camera-a", "sensor1"), ("camera-b", "sensor0"), ("camera-b", "sensor1")]
    assert all(item["frame"]["sampling"] == {"method": "FIXED_STRIDE", "stride": 2} for item in groups[0]["observations"])
    assert all(decoder.closed for decoder in FakeDecoder.instances)
    summary = summarize_group(groups[0])
    assert "pixels" not in summary["observations"][0]
    assert len(summary["observations"][0]["pixel_sha256"]) == 64


@pytest.mark.iterator_synthetic
def test_unequal_length_is_explicit_missing_not_duplicated() -> None:
    dataset = contract("short", "long")
    setup_fake(dataset, {"short": 1, "long": 2})
    groups = list(iterate_decoded_groups(
        contract=dataset, timings_by_camera={"short": timing(1), "long": timing(2)},
        dimensions_by_camera={"short": (4, 2), "long": (4, 2)},
        selection=FrameSelection(0, 2, 1), decoder_factory=FakeDecoder,
    ))
    missing = [item for item in groups[1]["observations"] if item["camera_id"] == "short"]
    assert len(missing) == 2
    assert all(item["observation_status"] == "MISSING" and item["reason"] == "EARLY_EOF" for item in missing)


@pytest.mark.iterator_synthetic
def test_error_propagates_and_all_resources_close() -> None:
    dataset = contract("bad", "good")
    setup_fake(dataset, {"bad": 1, "good": 1})
    FakeDecoder.failure_asset = dataset["cameras"][0]["canonical_asset_path"]
    with pytest.raises(DecodingError, match="decoder failed"):
        list(iterate_decoded_groups(
            contract=dataset, timings_by_camera={"bad": timing(1), "good": timing(1)},
            dimensions_by_camera={"bad": (4, 2), "good": (4, 2)},
            selection=FrameSelection(0, 1, 1), decoder_factory=FakeDecoder,
        ))
    assert all(decoder.closed for decoder in FakeDecoder.instances)


@pytest.mark.iterator_synthetic
def test_invalid_camera_and_sensor_are_rejected() -> None:
    dataset = contract("camera")
    setup_fake(dataset, {"camera": 1})
    common = {
        "contract": dataset,
        "timings_by_camera": {"camera": timing(1)},
        "dimensions_by_camera": {"camera": (4, 2)},
        "selection": FrameSelection(0, 1, 1),
        "decoder_factory": FakeDecoder,
    }
    with pytest.raises(IteratorContractError) as error:
        list(iterate_decoded_groups(**common, camera_ids={"unknown"}))
    assert error.value.code == "CAMERA_ID_INVALID"
    with pytest.raises(IteratorContractError) as error:
        list(iterate_decoded_groups(**common, sensor_ids={"sensor2"}))
    assert error.value.code == "SENSOR_ID_INVALID"
