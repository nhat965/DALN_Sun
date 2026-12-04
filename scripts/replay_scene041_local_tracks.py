"""Replay accepted Scene041 detections through the frozen local tracker only."""

import argparse
import hashlib
import json
import os
import re
import sys
import tempfile
from collections import Counter, defaultdict
from dataclasses import asdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STORE = Path('reports/generated/physicalai-detection')
RUN = STORE / 'p2-01-stage-d2-full-02'
MANIFEST_HASH = 'c2e335fb75343fcb6c1c29f236cfce2699d0a5fe2af476f1d196ec5d5e892e47'
SEAL_HASH = '75ac3e3b03f9c188fdcbd4cb2a020f6337840445321e990aaca18b47c4040938'
RECEIPT_HASH = '90ca3fc94684ea40ce8c663140c11ccf3d09d2a4dedc3ec7feb3c17675e5f0f9'
SOURCE_HASH = 'cb67fac4b1f02f38057e54e35f7efe6915e63e397bde90cb78bf3bdb1757c465'
BINDING_HASH = '7223da61791da8752f13895a38cb617a64ba47bdd7a1dcb1b86646103d05cc85'
TRACKER_HASH = '3491c29697fff427a41b4d1206e92fd10a9520373f9be67eb7afc4d127136e94'
CAMERAS = [f'camera_{index:04d}' for index in range(361, 371)]
FRAMES = 300
SPACE = 'MONO_ENCODED_PIXELS'
TIMEBASE = {'numerator': 1, 'denominator': 15360, 'unit': 'second'}


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read_pinned(relative, digest, limit, size=None):
    source = ROOT / relative
    require(source.resolve(strict=True) == source, f'Redirected input: {relative}')
    require(source.is_file(), f'Expected a regular input file: {relative}')
    with source.open('rb') as stream:
        data = stream.read(limit + 1)
    require(len(data) <= limit and (size is None or len(data) == size) and sha(data) == digest,
            f'Input bytes differ from the authorized evidence: {relative}')
    return data


def json_lines(relative, integrity, limit):
    data = read_pinned(relative, integrity['sha256'], limit, integrity['size_bytes'])
    rows = data.splitlines()
    require((not data or data.endswith(b'\n')) and len(rows) == integrity['record_count'],
            f'Record count mismatch: {relative}')
    return (json.loads(row) for row in rows)


def validate_timestamp(timestamp):
    ticks = timestamp['ticks']
    require(timestamp['status'] == 'AVAILABLE' and timestamp['source'] == 'PRESENTATION_TIMESTAMP'
            and timestamp['timebase'] == TIMEBASE and type(ticks) is int and ticks >= 0,
            'Unexpected timestamp context')
    return ticks


def read_evidence():
    manifest = json.loads(read_pinned(RUN / 'run-manifest.json', MANIFEST_HASH, 512 * 1024))
    receipt = json.loads(read_pinned(STORE / f'{RUN.name}.operator-evidence/produce-receipt.json', RECEIPT_HASH, 16384))
    seal = json.loads(read_pinned(STORE / f'{RUN.name}.seal-evidence/seal.json', SEAL_HASH, 16384))
    require(seal['status'] == 'SEALED_FULL' and seal['full_receipt'] == receipt
            and receipt['kind'] == 'FULL' and receipt['images'] == len(CAMERAS) * FRAMES
            and receipt['run_manifest_sha256'] == MANIFEST_HASH, 'Receipt and seal disagree')
    read_pinned(Path('datasets/manifests/physicalai-smartspaces-scene041.json'), SOURCE_HASH, 262144)
    require(manifest['status'] == 'COMPLETE' and manifest['evidence_class'] == 'MODEL_PREDICTION'
            and manifest['manifest_sha256'] == receipt['execution']['manifest_sha256'] == SOURCE_HASH
            and manifest['selection'] == {'camera_ids': CAMERAS, 'end_exclusive': FRAMES, 'kind': 'FULL',
                                          'start': 0, 'stride': 1}, 'Unexpected prediction scope')
    binding = json.loads(read_pinned(Path('configs/runtime/physicalai-scene041-30fps-1.0.0.json'), BINDING_HASH, 16384))
    require(binding['dataset_scope'] == manifest['dataset_scope']
            and binding['source_fps'] == {'numerator': 30, 'denominator': 1}
            and binding['tracker_overrides'] == {'nominal_frame_rate': 30}
            and binding['one_source_frame_per_update'] and not binding['downsample'], 'Unexpected runtime binding')
    read_pinned(Path('packages/local_tracking/bytetrack.py'), TRACKER_HASH, 65536)
    return manifest, binding


def read_detections(manifest, detection_type):
    frames = defaultdict(list)
    seen = set()
    expected_paths = {f'shards/{camera}-{shard:03d}.jsonl': (camera, shard)
                      for camera in CAMERAS for shard in range(FRAMES // 10)}
    for artifact in manifest['shards']:
        relative = artifact['relative_path']
        require(relative in expected_paths and artifact['data_mode'] == 'PREDICTED'
                and artifact['artifact_status'] == 'COMPLETE'
                and artifact['dataset_scope'] == manifest['dataset_scope'], 'Unexpected shard address or scope')
        camera, shard = expected_paths.pop(relative)
        for row in json_lines(RUN / relative, artifact['integrity'], 8 * 1024 * 1024):
            frame = row['frame']
            index = frame['source_frame_index']
            require(row['schema_version'] == '1.2.0' and row['data_mode'] == 'PREDICTED'
                    and row['record_type'] == 'DETECTION' and row['dataset_scope'] == manifest['dataset_scope']
                    and row['provenance']['classification'] == 'SYNTHETIC'
                    and row['producer']['artifact_sha256'] == manifest['model_sha256']
                    and frame['camera_id'] == camera and frame['sensor_id'] == f'{camera}:rgb'
                    and frame['video_asset_id'] == f'video:{camera}' and shard * 10 <= index < (shard + 1) * 10
                    and frame['image'] == {'coordinate_space': SPACE, 'width': 1920, 'height': 1080},
                    'Unexpected detection scope or frame coordinate semantics')
            payload = row['payload']
            box = payload['bounding_box']
            score = payload['detection_score']
            x1, y1, x2, y2 = box['values']
            require(payload['class']['class_id'] == 0 and payload['class']['class_name'] == 'person'
                    and payload['validity_status'] == 'VALID' and box['coordinate_space'] == SPACE
                    and box['format'] == 'XYXY' and box['edge_convention'] == 'CONTINUOUS_HALF_OPEN'
                    and box['image_width'] == 1920 and box['image_height'] == 1080
                    and 0 <= x1 < x2 <= 1920 and 0 <= y1 < y2 <= 1080 and score['status'] == 'AVAILABLE'
                    and .10 <= score['value'] <= 1, 'Unexpected canonical detection box or score')
            identity = row['record_id']
            require(identity not in seen, 'Duplicate detection ID')
            seen.add(identity)
            frames[camera, index].append((validate_timestamp(frame['timestamp']),
                                          detection_type(identity, (x1, y1, x2, y2), score['value'])))
    require(not expected_paths and len(seen) == 19185, 'Incomplete detection population')
    return frames


def read_coverage(manifest, detections):
    artifact = manifest['coverage']
    require(artifact['relative_path'] == 'coverage.jsonl', 'Unknown coverage artifact address')
    frames = {}
    for row in json_lines(RUN / 'coverage.jsonl', artifact['integrity'], 4 * 1024 * 1024):
        camera, index = row['camera_id'], row['source_frame_index']
        key = camera, index
        require(camera in CAMERAS and 0 <= index < FRAMES and key not in frames
                and row['dataset_scope'] == manifest['dataset_scope'], 'Unexpected coverage scope')
        ticks = validate_timestamp(row['timestamp'])
        inputs = detections.get(key, [])
        ids = sorted(detection.detection_id.encode() + b'\n' for _, detection in inputs)
        expected = 'PROCESSED_DETECTIONS' if inputs else 'PROCESSED_EMPTY'
        require(len(inputs) == row['prediction_count'] <= 300 and row['status'] == expected
                and row['reason'] is None and sha(b''.join(ids)) == row['prediction_ids_sha256']
                and all(observation_ticks == ticks for observation_ticks, _ in inputs), 'Coverage does not bind detections')
        frames[key] = ticks
    require(len(frames) == len(CAMERAS) * FRAMES, 'Coverage is incomplete')
    for camera in CAMERAS:
        require(all(frames[camera, index] > frames[camera, index - 1] for index in range(1, FRAMES)),
                f'Non-monotonic PTS for {camera}')
    return frames


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def replay_camera(camera, detections, timeline, tracker):
    output_digest = hashlib.sha256()
    lifecycle = Counter()
    previous_observed = {}
    continuities = Counter()
    gap_frames = []
    reactivated = 0
    detections_seen = 0
    empty = 0
    for index in range(FRAMES):
        inputs = [item for _, item in detections.get((camera, index), [])]
        ticks = timeline[camera, index]
        detections_seen += len(inputs)
        empty += not inputs
        observations = tracker.update(index, inputs)
        output_digest.update(canonical([index, ticks, [asdict(row) for row in observations]]) + b'\n')
        for row in observations:
            lifecycle[row.state] += 1
            if row.observation_status != 'OBSERVED':
                continue
            track = row.local_track_id
            reactivated += row.reactivated
            last = previous_observed.get(track)
            if last is None or index != last + 1:
                continuities[track] += 1
            if last is not None and index > last + 1:
                gap_frames.append(index - last - 1)
            previous_observed[track] = index
    return {
        'camera_id': camera, 'sensor_id': f'{camera}:rgb', 'updates': FRAMES, 'saved_detections': detections_seen,
        'processed_empty_input_frames': empty, 'pts_first_tick': timeline[camera, 0],
        'pts_last_tick': timeline[camera, FRAMES - 1], 'local_tracks_with_observations': len(previous_observed),
        'lifecycle_observation_counts': dict(lifecycle), 'reactivated_observations': reactivated,
        'observed_contiguous_runs': sum(continuities.values()),
        'local_tracks_with_multiple_observed_runs': sum(count > 1 for count in continuities.values()),
        'observed_same_local_id_gap_count': len(gap_frames), 'observed_same_local_id_gap_frames_total': sum(gap_frames),
        'observed_same_local_id_gap_frames_max': max(gap_frames, default=0), 'observation_sha256': output_digest.hexdigest(),
    }


def run(camera_count):
    manifest, binding = read_evidence()
    sys.path.insert(0, str(ROOT))
    from packages.local_tracking.bytetrack import ByteTrack, ByteTrackConfig, Detection

    config = ByteTrackConfig(**binding['tracker_overrides'])
    expected = (.25, .10, .35, .80, .50, .70, 30, 30, 300)
    require(tuple(asdict(config).values()) == expected, 'Frozen tracker configuration differs')
    detections = read_detections(manifest, Detection)
    timeline = read_coverage(manifest, detections)
    reports = []
    for camera in CAMERAS[:camera_count]:
        tracker = ByteTrack(config)
        require(tracker.max_time_lost == 30, 'Unexpected tracker expiry binding')
        reports.append(replay_camera(camera, detections, timeline, tracker))
    report = {
        'schema_version': 1, 'kind': 'SCENE041_LOCAL_TRACKING_OPERATIONAL_REPLAY', 'status': 'COMPLETE',
        'classification': 'SYNTHETIC', 'dataset_scope': manifest['dataset_scope'],
        'input_manifest_sha256': MANIFEST_HASH, 'input_receipt_sha256': RECEIPT_HASH, 'input_seal_sha256': SEAL_HASH,
        'input_source_manifest_sha256': SOURCE_HASH, 'tracker_implementation_sha256': TRACKER_HASH,
        'tracker_binding_sha256': BINDING_HASH, 'source_fps': binding['source_fps'], 'source_timebase': TIMEBASE,
        'timeline_id': binding['timeline_id'], 'physical_synchronization': 'UNVERIFIED',
        'tracker_config': asdict(config), 'max_time_lost': 30, 'frame_range': [0, FRAMES],
        'cameras': reports, 'scientific_evaluation': 'NOT_EVALUATED', 'ground_truth_consumed': False,
        'model_inference_performed': False, 'cross_camera_association_performed': False,
        'continuity_definition': 'An observed run ends at the first missing observed update for the same local ID.',
    }
    return {**report, 'semantic_sha256': sha(canonical(report))}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run-name', required=True)
    parser.add_argument('--camera-count', type=int, choices=[3, 10], default=10)
    args = parser.parse_args()
    require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,79}', args.run_name), 'Invalid run name')
    parent = ROOT / 'reports/generated'
    require(parent.resolve(strict=True) == parent and parent.is_dir(), 'Unexpected output parent')
    target = parent / f'scene041-local-tracking-{args.run_name}.json'
    require(not target.exists() and not target.is_symlink(), 'Existing replay evidence will not be overwritten')
    report = run(args.camera_count)
    with tempfile.NamedTemporaryFile(dir=parent, prefix='.scene041-tracking-', delete=False) as output:
        temporary = Path(output.name)
    try:
        temporary.write_bytes(canonical(report) + b'\n')
        os.link(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    print(json.dumps({'path': str(target), 'semantic_sha256': report['semantic_sha256'], 'cameras': len(report['cameras'])}, ensure_ascii=True))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError) as error:
        sys.exit(str(error))
