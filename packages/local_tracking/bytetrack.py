"""Tracking-only ByteTrack port.

ADAPTED from FoundationVision/ByteTrack revision
d1bf0191adff59bc8fcfeaa0b33d3d1642552a99:
``yolox/tracker/{byte_tracker,basetrack,kalman_filter,matching}.py``.

Copyright (c) 2021 Yifu Zhang. Licensed under the MIT License. This port
removes the YOLOX/PyTorch/SciPy/LAP dependencies, accepts canonical xyxy
detections, uses NumPy for Kalman filtering and a deterministic Hungarian
assignment, and exposes lifecycle observations needed by the local contract.
The high/low association, score fusion, confirmation, reactivation, duplicate
removal, and frame-rate-scaled track-buffer semantics follow the pinned source.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from enum import IntEnum

import numpy as np


class TrackingError(ValueError):
    """Rejected local-tracking input."""


@dataclass(frozen=True)
class ByteTrackConfig:
    high_threshold: float = 0.25
    low_threshold: float = 0.10
    new_track_threshold: float = 0.35
    match_threshold: float = 0.80
    low_match_threshold: float = 0.50
    unconfirmed_match_threshold: float = 0.70
    track_buffer: int = 30
    nominal_frame_rate: float = 15.0
    maximum_detections_per_frame: int = 300

    def validate(self) -> None:
        values = (
            self.low_threshold,
            self.high_threshold,
            self.new_track_threshold,
            self.match_threshold,
            self.low_match_threshold,
            self.unconfirmed_match_threshold,
        )
        if not all(math.isfinite(value) and 0 < value < 1 for value in values):
            raise TrackingError("All ByteTrack thresholds must be finite and in (0, 1).")
        if not self.low_threshold < self.high_threshold <= self.new_track_threshold:
            raise TrackingError("Expected low < high <= new-track threshold.")
        if self.track_buffer < 1 or not 0 < self.nominal_frame_rate <= 240:
            raise TrackingError("Track buffer and nominal frame rate are invalid.")
        if not 1 <= self.maximum_detections_per_frame <= 10_000:
            raise TrackingError("Detection limit is invalid.")


@dataclass(frozen=True)
class Detection:
    detection_id: str
    xyxy: tuple[float, float, float, float]
    score: float

    def validate(self) -> None:
        if not self.detection_id or len(self.detection_id) > 500:
            raise TrackingError("Detection identifier is invalid.")
        if len(self.xyxy) != 4 or not all(math.isfinite(value) for value in self.xyxy):
            raise TrackingError("Detection box must contain four finite values.")
        x1, y1, x2, y2 = self.xyxy
        if x2 <= x1 or y2 <= y1:
            raise TrackingError("Detection box must have positive area.")
        if not math.isfinite(self.score) or not 0 <= self.score <= 1:
            raise TrackingError("Detection score must be finite and in [0, 1].")


@dataclass(frozen=True)
class TrackObservation:
    local_track_id: int
    xyxy: tuple[float, float, float, float]
    state: str
    observation_status: str
    detection_id: str | None
    score: float | None
    reactivated: bool = False


class _State(IntEnum):
    NEW = 0
    TRACKED = 1
    LOST = 2
    REMOVED = 3


class _KalmanFilter:
    def __init__(self) -> None:
        ndim = 4
        self.motion = np.eye(2 * ndim, dtype=np.float64)
        for index in range(ndim):
            self.motion[index, ndim + index] = 1.0
        self.update_matrix = np.eye(ndim, 2 * ndim, dtype=np.float64)
        self.position_weight = 1.0 / 20
        self.velocity_weight = 1.0 / 160

    def initiate(self, measurement: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        mean = np.r_[measurement, np.zeros_like(measurement)]
        height = measurement[3]
        std = np.array([
            2 * self.position_weight * height,
            2 * self.position_weight * height,
            1e-2,
            2 * self.position_weight * height,
            10 * self.velocity_weight * height,
            10 * self.velocity_weight * height,
            1e-5,
            10 * self.velocity_weight * height,
        ])
        return mean, np.diag(np.square(std))

    def predict(self, mean: np.ndarray, covariance: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        height = mean[3]
        std = np.array([
            self.position_weight * height,
            self.position_weight * height,
            1e-2,
            self.position_weight * height,
            self.velocity_weight * height,
            self.velocity_weight * height,
            1e-5,
            self.velocity_weight * height,
        ])
        return (
            self.motion @ mean,
            self.motion @ covariance @ self.motion.T + np.diag(np.square(std)),
        )

    def update(
        self, mean: np.ndarray, covariance: np.ndarray, measurement: np.ndarray
    ) -> tuple[np.ndarray, np.ndarray]:
        projected_mean = self.update_matrix @ mean
        height = mean[3]
        innovation_std = np.array([
            self.position_weight * height,
            self.position_weight * height,
            1e-1,
            self.position_weight * height,
        ])
        projected_covariance = (
            self.update_matrix @ covariance @ self.update_matrix.T
            + np.diag(np.square(innovation_std))
        )
        gain = np.linalg.solve(
            projected_covariance, self.update_matrix @ covariance.T
        ).T
        innovation = measurement - projected_mean
        return (
            mean + gain @ innovation,
            covariance - gain @ projected_covariance @ gain.T,
        )


class _Track:
    def __init__(self, detection: Detection) -> None:
        self._tlwh = _xyxy_to_tlwh(detection.xyxy)
        self.detection_id = detection.detection_id
        self.score = detection.score
        self.mean: np.ndarray | None = None
        self.covariance: np.ndarray | None = None
        self.kalman: _KalmanFilter | None = None
        self.track_id = 0
        self.state = _State.NEW
        self.activated = False
        self.frame_id = 0
        self.start_frame = 0
        self.reactivated = False

    @property
    def end_frame(self) -> int:
        return self.frame_id

    @property
    def tlwh(self) -> np.ndarray:
        if self.mean is None:
            return self._tlwh.copy()
        result = self.mean[:4].copy()
        result[2] *= result[3]
        result[:2] -= result[2:] / 2
        return result

    @property
    def xyxy(self) -> np.ndarray:
        result = self.tlwh
        result[2:] += result[:2]
        return result

    def predict(self) -> None:
        if self.mean is None or self.covariance is None or self.kalman is None:
            return
        mean = self.mean.copy()
        if self.state != _State.TRACKED:
            mean[7] = 0
        self.mean, self.covariance = self.kalman.predict(mean, self.covariance)

    def activate(self, kalman: _KalmanFilter, frame_id: int, track_id: int) -> None:
        self.kalman = kalman
        self.track_id = track_id
        self.mean, self.covariance = kalman.initiate(_tlwh_to_xyah(self._tlwh))
        self.state = _State.TRACKED
        self.activated = frame_id == 1
        self.frame_id = frame_id
        self.start_frame = frame_id

    def update(self, detection: _Track, frame_id: int, *, reactivated: bool = False) -> None:
        assert self.kalman is not None and self.mean is not None and self.covariance is not None
        self.mean, self.covariance = self.kalman.update(
            self.mean, self.covariance, _tlwh_to_xyah(detection.tlwh)
        )
        self.state = _State.TRACKED
        self.activated = True
        self.frame_id = frame_id
        self.score = detection.score
        self.detection_id = detection.detection_id
        self.reactivated = reactivated


def _xyxy_to_tlwh(box: tuple[float, float, float, float]) -> np.ndarray:
    result = np.asarray(box, dtype=np.float64).copy()
    result[2:] -= result[:2]
    return result


def _tlwh_to_xyah(box: np.ndarray) -> np.ndarray:
    result = box.copy()
    result[:2] += result[2:] / 2
    result[2] /= result[3]
    return result


def _iou_distance(tracks: list[_Track], detections: list[_Track]) -> np.ndarray:
    if not tracks or not detections:
        return np.empty((len(tracks), len(detections)), dtype=np.float64)
    left = np.asarray([track.xyxy for track in tracks])
    right = np.asarray([track.xyxy for track in detections])
    top_left = np.maximum(left[:, None, :2], right[None, :, :2])
    bottom_right = np.minimum(left[:, None, 2:], right[None, :, 2:])
    intersection = np.prod(np.maximum(0.0, bottom_right - top_left), axis=2)
    left_area = np.prod(left[:, 2:] - left[:, :2], axis=1)[:, None]
    right_area = np.prod(right[:, 2:] - right[:, :2], axis=1)[None, :]
    return 1.0 - intersection / np.maximum(left_area + right_area - intersection, 1e-12)


def _fuse_score(cost: np.ndarray, detections: list[_Track]) -> np.ndarray:
    if cost.size == 0:
        return cost
    scores = np.asarray([detection.score for detection in detections])[None, :]
    return 1.0 - (1.0 - cost) * scores


def _linear_assignment(
    cost: np.ndarray, threshold: float
) -> tuple[list[tuple[int, int]], tuple[int, ...], tuple[int, ...]]:
    rows, columns = cost.shape
    if rows == 0 or columns == 0:
        return [], tuple(range(rows)), tuple(range(columns))
    # Add one private unmatched column per row. The shortest augmenting-path
    # Hungarian implementation below is deterministic and requires rows <= cols.
    extended = np.full((rows, columns + rows), threshold + 1e-9, dtype=np.float64)
    extended[:, :columns] = np.where(cost <= threshold, cost, threshold + 1.0)
    for row in range(rows):
        extended[row, columns + row] = threshold
    assignment = _hungarian_rows(extended)
    matches = sorted(
        (row, column)
        for row, column in enumerate(assignment)
        if column < columns and cost[row, column] <= threshold
    )
    matched_rows = {row for row, _ in matches}
    matched_columns = {column for _, column in matches}
    return (
        matches,
        tuple(row for row in range(rows) if row not in matched_rows),
        tuple(column for column in range(columns) if column not in matched_columns),
    )


def _hungarian_rows(cost: np.ndarray) -> list[int]:
    rows, columns = cost.shape
    u = np.zeros(rows + 1)
    v = np.zeros(columns + 1)
    matching = np.zeros(columns + 1, dtype=np.int64)
    predecessor = np.zeros(columns + 1, dtype=np.int64)
    for row in range(1, rows + 1):
        matching[0] = row
        minimum = np.full(columns + 1, np.inf)
        used = np.zeros(columns + 1, dtype=bool)
        column0 = 0
        while True:
            used[column0] = True
            active_row = matching[column0]
            delta = np.inf
            column1 = 0
            for column in range(1, columns + 1):
                if used[column]:
                    continue
                current = cost[active_row - 1, column - 1] - u[active_row] - v[column]
                if current < minimum[column]:
                    minimum[column] = current
                    predecessor[column] = column0
                if minimum[column] < delta:
                    delta = minimum[column]
                    column1 = column
            for column in range(columns + 1):
                if used[column]:
                    u[matching[column]] += delta
                    v[column] -= delta
                else:
                    minimum[column] -= delta
            column0 = column1
            if matching[column0] == 0:
                break
        while True:
            column1 = predecessor[column0]
            matching[column0] = matching[column1]
            column0 = column1
            if column0 == 0:
                break
    result = [-1] * rows
    for column in range(1, columns + 1):
        if matching[column] != 0:
            result[matching[column] - 1] = column - 1
    return result


def _join(left: list[_Track], right: list[_Track]) -> list[_Track]:
    result = list(left)
    identifiers = {track.track_id for track in result}
    for track in right:
        if track.track_id not in identifiers:
            result.append(track)
            identifiers.add(track.track_id)
    return result


def _subtract(left: list[_Track], right: list[_Track]) -> list[_Track]:
    removed = {track.track_id for track in right}
    return [track for track in left if track.track_id not in removed]


def _remove_duplicates(
    tracked: list[_Track], lost: list[_Track]
) -> tuple[list[_Track], list[_Track]]:
    distance = _iou_distance(tracked, lost)
    duplicate_tracked: set[int] = set()
    duplicate_lost: set[int] = set()
    for tracked_index, lost_index in zip(*np.where(distance < 0.15), strict=True):
        tracked_age = tracked[tracked_index].frame_id - tracked[tracked_index].start_frame
        lost_age = lost[lost_index].frame_id - lost[lost_index].start_frame
        if tracked_age > lost_age:
            duplicate_lost.add(int(lost_index))
        else:
            duplicate_tracked.add(int(tracked_index))
    return (
        [track for index, track in enumerate(tracked) if index not in duplicate_tracked],
        [track for index, track in enumerate(lost) if index not in duplicate_lost],
    )


class ByteTrack:
    """One stateful tracker instance for exactly one camera/sensor scope."""

    def __init__(self, config: ByteTrackConfig | None = None) -> None:
        self.config = config or ByteTrackConfig()
        self.config.validate()
        self.kalman = _KalmanFilter()
        self.tracked: list[_Track] = []
        self.lost: list[_Track] = []
        self.removed: list[_Track] = []
        self.frame_id = 0
        self.source_frame_index: int | None = None
        self.next_track_id = 1
        self.max_time_lost = max(
            1, int(self.config.nominal_frame_rate / 30.0 * self.config.track_buffer)
        )

    def reset(self) -> None:
        self.__init__(self.config)

    def update(
        self, source_frame_index: int, detections: list[Detection]
    ) -> list[TrackObservation]:
        if source_frame_index < 0:
            raise TrackingError("Source frame index cannot be negative.")
        if self.source_frame_index is not None and source_frame_index != self.source_frame_index + 1:
            raise TrackingError("MVP ByteTrack adapter requires contiguous source frames.")
        if len(detections) > self.config.maximum_detections_per_frame:
            raise TrackingError("Detection count exceeds the configured per-frame limit.")
        seen: set[str] = set()
        for detection in detections:
            detection.validate()
            if detection.detection_id in seen:
                raise TrackingError("Duplicate detection identifier in one frame.")
            seen.add(detection.detection_id)
        detections = sorted(detections, key=lambda item: (-item.score, item.detection_id))
        self.source_frame_index = source_frame_index
        self.frame_id += 1
        return self._update(detections)

    def _update(self, inputs: list[Detection]) -> list[TrackObservation]:
        activated: list[_Track] = []
        refound: list[_Track] = []
        newly_lost: list[_Track] = []
        newly_removed: list[_Track] = []
        high = [_Track(item) for item in inputs if item.score > self.config.high_threshold]
        low = [
            _Track(item) for item in inputs
            if self.config.low_threshold < item.score <= self.config.high_threshold
        ]
        unconfirmed = [track for track in self.tracked if not track.activated]
        confirmed = [track for track in self.tracked if track.activated]
        pool = _join(confirmed, self.lost)
        for track in pool:
            track.reactivated = False
            track.predict()
        matches, unmatched_pool, unmatched_high = _linear_assignment(
            _fuse_score(_iou_distance(pool, high), high), self.config.match_threshold
        )
        for track_index, detection_index in matches:
            track = pool[track_index]
            was_lost = track.state == _State.LOST
            track.update(high[detection_index], self.frame_id, reactivated=was_lost)
            (refound if was_lost else activated).append(track)
        remaining_tracked = [
            pool[index] for index in unmatched_pool if pool[index].state == _State.TRACKED
        ]
        low_matches, unmatched_tracked, _ = _linear_assignment(
            _iou_distance(remaining_tracked, low), self.config.low_match_threshold
        )
        for track_index, detection_index in low_matches:
            track = remaining_tracked[track_index]
            track.update(low[detection_index], self.frame_id)
            activated.append(track)
        for track_index in unmatched_tracked:
            track = remaining_tracked[track_index]
            track.state = _State.LOST
            newly_lost.append(track)
        remaining_high = [high[index] for index in unmatched_high]
        unconfirmed_matches, unmatched_unconfirmed, unmatched_new = _linear_assignment(
            _fuse_score(_iou_distance(unconfirmed, remaining_high), remaining_high),
            self.config.unconfirmed_match_threshold,
        )
        for track_index, detection_index in unconfirmed_matches:
            track = unconfirmed[track_index]
            track.update(remaining_high[detection_index], self.frame_id)
            activated.append(track)
        for track_index in unmatched_unconfirmed:
            track = unconfirmed[track_index]
            track.state = _State.REMOVED
            newly_removed.append(track)
        for detection_index in unmatched_new:
            track = remaining_high[detection_index]
            if track.score < self.config.new_track_threshold:
                continue
            track.activate(self.kalman, self.frame_id, self.next_track_id)
            self.next_track_id += 1
            activated.append(track)
        for track in self.lost:
            if self.frame_id - track.end_frame > self.max_time_lost:
                track.state = _State.REMOVED
                newly_removed.append(track)
        self.tracked = [track for track in self.tracked if track.state == _State.TRACKED]
        self.tracked = _join(_join(self.tracked, activated), refound)
        self.lost = _subtract(self.lost, self.tracked)
        self.lost.extend(newly_lost)
        self.lost = _subtract(self.lost, newly_removed)
        self.removed.extend(newly_removed)
        self.tracked, self.lost = _remove_duplicates(self.tracked, self.lost)
        observed_ids = {track.track_id for track in activated + refound}
        observations: list[TrackObservation] = []
        for track in sorted(self.tracked, key=lambda item: item.track_id):
            if not track.activated:
                state = "UNCONFIRMED"
            else:
                state = "ACTIVE"
            if track.track_id in observed_ids or self.frame_id == track.start_frame:
                observations.append(self._observation(track, state, "OBSERVED"))
        for track in sorted(newly_lost, key=lambda item: item.track_id):
            observations.append(self._observation(track, "LOST", "PREDICTED"))
        for track in sorted(newly_removed, key=lambda item: item.track_id):
            observations.append(self._observation(track, "TERMINATED", "PREDICTED"))
        return observations

    @staticmethod
    def _observation(track: _Track, state: str, status: str) -> TrackObservation:
        box = tuple(float(value) for value in track.xyxy)
        return TrackObservation(
            local_track_id=track.track_id,
            xyxy=box,
            state=state,
            observation_status=status,
            detection_id=track.detection_id if status == "OBSERVED" else None,
            score=track.score if status == "OBSERVED" else None,
            reactivated=track.reactivated,
        )
