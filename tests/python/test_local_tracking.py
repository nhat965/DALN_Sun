from __future__ import annotations

import pytest

from packages.local_tracking.bytetrack import (
    ByteTrack,
    ByteTrackConfig,
    Detection,
    TrackingError,
)

pytestmark = pytest.mark.tracker_unit


def detection(identifier: str, x: float, score: float = 0.9) -> Detection:
    return Detection(identifier, (x, 10.0, x + 20.0, 60.0), score)


def active_ids(observations):
    return [item.local_track_id for item in observations if item.state == "ACTIVE"]


def test_single_person_keeps_identity() -> None:
    tracker = ByteTrack()
    first = tracker.update(0, [detection("d0", 10)])
    second = tracker.update(1, [detection("d1", 11)])
    assert first[0].state == "ACTIVE"
    assert active_ids(second) == [1]
    assert second[0].detection_id == "d1"


def test_multiple_people_are_independent_and_deterministic() -> None:
    def run():
        tracker = ByteTrack()
        tracker.update(0, [detection("right", 100), detection("left", 10)])
        return tracker.update(1, [detection("left-2", 12), detection("right-2", 98)])

    assert run() == run()
    assert sorted(active_ids(run())) == [1, 2]


def test_low_confidence_second_association() -> None:
    tracker = ByteTrack()
    tracker.update(0, [detection("high-0", 10)])
    observations = tracker.update(1, [detection("low-1", 11, 0.20)])
    assert active_ids(observations) == [1]
    assert observations[0].score == pytest.approx(0.20)


def test_temporary_miss_and_reactivation() -> None:
    tracker = ByteTrack()
    tracker.update(0, [detection("d0", 10)])
    lost = tracker.update(1, [])
    assert [(item.local_track_id, item.state, item.observation_status) for item in lost] == [
        (1, "LOST", "PREDICTED")
    ]
    assert lost[0].score is None and lost[0].detection_id is None
    reactivated = tracker.update(2, [detection("d2", 11)])
    assert active_ids(reactivated) == [1]
    assert reactivated[0].reactivated is True


def test_track_termination_after_frame_rate_scaled_buffer() -> None:
    tracker = ByteTrack(ByteTrackConfig(track_buffer=2, nominal_frame_rate=30))
    tracker.update(0, [detection("d0", 10)])
    tracker.update(1, [])
    tracker.update(2, [])
    terminated = tracker.update(3, [])
    assert [(item.local_track_id, item.state) for item in terminated] == [(1, "TERMINATED")]


def test_reset_restarts_local_scope() -> None:
    tracker = ByteTrack()
    tracker.update(0, [detection("d0", 10)])
    tracker.reset()
    assert tracker.update(0, [detection("new", 50)])[0].local_track_id == 1


@pytest.mark.parametrize(
    "bad",
    [
        Detection("nan", (0, 0, float("nan"), 1), 0.5),
        Detection("zero", (0, 0, 0, 1), 0.5),
        Detection("score", (0, 0, 1, 1), 1.5),
    ],
)
def test_invalid_detection_rejected(bad: Detection) -> None:
    with pytest.raises(TrackingError):
        ByteTrack().update(0, [bad])


def test_duplicate_identifier_rejected() -> None:
    with pytest.raises(TrackingError, match="Duplicate"):
        ByteTrack().update(0, [detection("same", 0), detection("same", 100)])


def test_frame_order_and_gaps_rejected() -> None:
    tracker = ByteTrack()
    tracker.update(4, [])
    with pytest.raises(TrackingError, match="contiguous"):
        tracker.update(6, [])


def test_instances_isolate_camera_sensor_state() -> None:
    left = ByteTrack()
    right = ByteTrack()
    assert left.update(0, [detection("left", 10)])[0].local_track_id == 1
    assert right.update(0, [detection("right", 100)])[0].local_track_id == 1


def test_maximum_sequence_input_is_bounded() -> None:
    config = ByteTrackConfig(maximum_detections_per_frame=1)
    with pytest.raises(TrackingError, match="exceeds"):
        ByteTrack(config).update(0, [detection("a", 0), detection("b", 100)])


def test_local_identifiers_are_monotonic_per_instance() -> None:
    tracker = ByteTrack(ByteTrackConfig(track_buffer=1, nominal_frame_rate=30))
    tracker.update(0, [detection("a", 0)])
    tracker.update(1, [])
    tracker.update(2, [])
    created = tracker.update(3, [detection("b", 100)])
    assert created[0].local_track_id == 2
