"""Evaluate saved Scene074 smoke detections against supplied person boxes only."""

import argparse
import hashlib
import json
import math
import os
import re
import sys
import tempfile
import time
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EVIDENCE = ROOT / 'reports/generated/autonomous-overnight/20261205-scene074'
SMOKE = EVIDENCE / 'scene074-smoke'
REVISION = 'd38193be60906679124732a4be9a6516821e2bed'
GT_ROOT = ROOT / f'datasets/raw/physicalai-smartspaces/{REVISION}/MTMC_Tracking_2024/test/scene_074'
CAMERA_IDS = [683, 684, 685]
ORDINALS = {camera: ordinal for ordinal, camera in enumerate(CAMERA_IDS)}
FRAME_COUNT = 30
WIDTH, HEIGHT = 1920, 1080
TIME_BASE = '1/15360'
SPACE = 'MONO_ENCODED_PIXELS'
PINS = {
    'protocol': 'd7a69f2d980bb49942296e213b412b9963bf13c0e35159b92dc51416287ba7d0',
    'dataset': '80a33ae024ec6c05ab99a5d657c004a4ab4b1dcc4beca5cbb3520658664fb066',
    'qualification': 'dced28dd0b7900ac53f26775fe4d19d89d9a6b85c55584324f6db047d0f06af8',
    'smoke': 'efac2527e02c67b5d2c5fc0ac17f4a61a120d4ed21b113509dceac4b6d4b2732',
    'metrics': '77daf0396206cd08aaead77decf7eff9ab18ab2656e5e1ae251385abad53a0a6',
    'gt': '74f13313ac79e383b0f0c215afd6fbcd88c4d1b5722b7832eb8e6ea1141624b5',
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def open_input(path):
    require(path.resolve(strict=True) == path and path.is_file(), f'Unsafe input path: {path}')
    return path.open('rb')


def read(path, pin, limit=256 * 1024, size=None):
    with open_input(path) as stream:
        data = stream.read(limit + 1)
    require(len(data) <= limit and (size is None or len(data) == size)
            and hashlib.sha256(data).hexdigest() == pin, f'Unexpected input bytes: {path.name}')
    return data


def smoke_rows(name, receipt):
    entry = receipt['artifacts'][name]
    data = read(SMOKE / name, entry['sha256'], size=entry['bytes'])
    require(data.endswith(b'\n'), f'Truncated JSONL: {name}')
    return [json.loads(line) for line in data.splitlines()]


def collect_gt():
    boxes = defaultdict(list)
    seen = set()
    digest = hashlib.sha256()
    byte_count = 0
    row_count = 0
    with open_input(GT_ROOT / 'ground_truth.txt') as stream:
        while line := stream.readline(512):
            row_count += 1
            byte_count += len(line)
            require(byte_count <= 69133291 and len(line) < 512, 'GT exceeded sealed size or row bound')
            digest.update(line)
            fields = line.split()
            require(len(fields) == 9, f'Legacy GT row length at {row_count}')
            camera, object_id, frame = map(int, fields[:3])
            if camera not in ORDINALS or not 0 <= frame < FRAME_COUNT:
                continue
            x, y, width, height = map(float, fields[3:7])
            key = (camera, frame, object_id)
            require(key not in seen and object_id >= 0 and all(map(math.isfinite, (x, y, width, height)))
                    and width > 0 and height > 0 and x < WIDTH and y < HEIGHT and x + width > 0 and y + height > 0,
                    f'Invalid, fully external, or duplicate selected GT at {row_count}')
            seen.add(key)
            boxes[camera, frame].append({'object_id': object_id, 'line': row_count, 'xywh': [x, y, width, height]})
    require(byte_count == 69133291 and row_count == 1555570 and digest.hexdigest() == PINS['gt'], 'GT consumed bytes mismatch')
    return boxes, byte_count, row_count


def is_prediction_basis(row, camera, index, ticks):
    return (row['camera'] == camera and type(row['frame']) is int and row['frame'] == index
            and type(row['pts_ticks']) is int and row['pts_ticks'] == ticks and row['time_base'] == TIME_BASE
            and row['coordinate_space'] == SPACE and row['data_mode'] == 'PREDICTED')


def collect_predictions(receipt, qualification):
    frames = {}
    predictions = defaultdict(list)
    seen = set()
    for camera_id in CAMERA_IDS:
        camera = f'camera_{camera_id:04d}'
        video = qualification['videos'][str(camera_id)]
        context = receipt['cameras'][camera]
        require(video['width'] == WIDTH and video['height'] == HEIGHT and video['time_base'] == TIME_BASE
                and video['fps'] == 30 and video['decoded_frames'] == len(video['pts_ticks']) == 300
                and video['declared_frames'] >= 300 and context['decode']['transient_rgb_bytes'] == WIDTH * HEIGHT * 3 * FRAME_COUNT,
                'Decode evidence does not support the fixed image population')
        ticks = video['pts_ticks'][:FRAME_COUNT]
        require(ticks == list(range(0, 512 * FRAME_COUNT, 512)), 'Unexpected qualified source PTS')
        rows = smoke_rows(f'{camera}.frames.jsonl', receipt)
        require(len(rows) == context['prediction']['processed_frames'] == FRAME_COUNT, 'Incomplete smoke coverage')
        for index, row in enumerate(rows):
            require(is_prediction_basis(row, camera, index, ticks[index]) and type(row['detections']) is int
                    and 0 <= row['detections'] <= 300, 'Unexpected frame coverage metadata')
            frames[camera_id, index] = row
        detections = smoke_rows(f'{camera}.detections.jsonl', receipt)
        require(len(detections) == context['prediction']['detection_records'], 'Smoke detection count mismatch')
        for row in detections:
            index = row['frame']
            identity = row['detection_id']
            score = row['score']
            box = row['xyxy']
            require(type(index) is int and 0 <= index < FRAME_COUNT and is_prediction_basis(row, camera, index, ticks[index])
                    and isinstance(identity, str) and identity not in seen
                    and re.fullmatch(f'{camera}:{index}:[0-9]+', identity)
                    and type(score) in (int, float) and .10 <= score <= 1
                    and len(box) == 4 and all(type(value) in (int, float) for value in box)
                    and 0 <= box[0] < box[2] <= WIDTH and 0 <= box[1] < box[3] <= HEIGHT,
                    'Unexpected smoke detection record')
            seen.add(identity)
            predictions[camera_id, index].append({'camera': ORDINALS[camera_id], 'frame': index,
                                                  'id': identity, 'score': score, 'box': box})
        require(sum(not row['detections'] for row in rows) == context['prediction']['zero_detection_frames'],
                'Smoke empty-image accounting mismatch')
    require(len(frames) == 90 and len(seen) == 311, 'Unexpected smoke population')
    require(all(frame['detections'] == len(predictions[key]) for key, frame in frames.items()),
            'Detection population does not bind to frame-level receipt')
    return predictions


def one_frame_oracle(evaluate):
    # After clipping, the GT covers ten columns and exactly matches the first box.
    # The duplicate is unmatched. Raw GT is 40 columns wide, so both IoUs are 0.25.
    image = {'camera': 0, 'frame': 0, 'eligible': True, 'gt': [{'object_id': 1, 'line': 1, 'xywh': [-30, 0, 40, 10]}],
             'predictions': [{'camera': 0, 'frame': 0, 'id': name, 'score': score, 'box': [0, 0, 10, 10]}
                             for name, score in [('first', .9), ('duplicate', .8)]]}
    policies = evaluate([image], [0])['policies']
    for policy, tp, ap in [('B_IMAGE_CLIPPED', 1, 1.0), ('A_RAW_GT_SAME_PREDICTIONS', 0, 0.0)]:
        value = policies[policy]['pooled']
        require(value['counts'] == {'TP': tp, 'FP': 2 - tp, 'FN': 1 - tp, 'GT': 1, 'predictions': 2}
                and value['metrics']['ap50']['value'] == ap and value['metrics']['ap50_95']['value'] == ap,
                f'One-image oracle failed: {policy}')


def run():
    protocol = json.loads(read(EVIDENCE / 'scene074-diagnostic-protocol.json', PINS['protocol']))
    dataset = json.loads(read(EVIDENCE / 'DATASET_MANIFEST.json', PINS['dataset']))
    qualification = json.loads(read(EVIDENCE / 'scene074-qualified.json', PINS['qualification']))
    receipt = json.loads(read(SMOKE / 'report.json', PINS['smoke']))
    read(ROOT / 'packages/physicalai_detection/metrics.py', PINS['metrics'])
    require(Path(dataset['root']) == GT_ROOT and dataset['split'] == 'test' and dataset['scene'] == 'scene_074'
            and dataset['revision'] == protocol['revision'] == qualification['revision'] == REVISION,
            'Unexpected dataset scope')
    scope = {'dataset': dataset['dataset'], 'revision': REVISION, 'edition': 'MTMC_Tracking_2024', 'split': 'test',
             'scene': 'scene_074', 'classification': 'SYNTHETIC_RETAIL', 'data_mode': 'PREDICTED'}
    require(receipt['scope'] == scope and receipt['status'] == 'OPERATIONAL_SMOKE_COMPLETE'
            and receipt['qualification_sha256'] == PINS['qualification'] and receipt['frame_range'] == [0, FRAME_COUNT]
            and receipt['coordinate_space'] == SPACE and receipt['sync_status'] == 'UNVERIFIED'
            and receipt['gt_use'] == 'SOURCE_DIGEST_VERIFICATION_ONLY' and protocol['cameraIds'] == CAMERA_IDS
            and protocol['frameStart'] == 0 and protocol['frameEndExclusive'] == FRAME_COUNT,
            'Smoke and frozen diagnostic protocol disagree')
    predictions = collect_predictions(receipt, qualification)
    truth, byte_count, row_count = collect_gt()
    require(truth, 'No positive publisher annotations in the fixed window')
    sys.path.insert(0, str(ROOT))
    from packages.physicalai_detection.metrics import canonical, digest, evaluate_images

    one_frame_oracle(evaluate_images)
    images = [{'camera': ORDINALS[camera], 'frame': frame, 'gt': truth.get((camera, frame), []),
               'predictions': rows, 'eligible': bool(truth.get((camera, frame)))}
              for (camera, frame), rows in sorted(predictions.items())]
    results = evaluate_images(images, list(ORDINALS.values()))
    require(results['image_count'] == 90 and sum(results['eligible_images_by_camera'].values()) == len(truth),
            'Evaluator eligibility totals disagree')
    eligible_predictions = sum(len(predictions[key]) for key in truth)
    for result in results['policies'].values():
        counts = result['pooled']['counts']
        require(counts['GT'] == sum(map(len, truth.values())) and counts['predictions'] == eligible_predictions
                and counts['TP'] + counts['FN'] == counts['GT'] and counts['TP'] + counts['FP'] == counts['predictions'],
                'Evaluator count totals disagree')
    report = {'schema_version': 1, 'status': 'EXPLORATORY_ANNOTATION_RELATIVE', 'scope': scope,
              'protocol': protocol, 'input_sha256': PINS, 'camera_ordinals': ORDINALS, 'model': receipt['model'],
              'coordinate_space': SPACE, 'frame_timebase': TIME_BASE, 'physical_synchronization': 'UNVERIFIED',
              'truth_bytes_verified': byte_count, 'truth_source_rows_verified': row_count,
              'oracle': 'PASS_SYNTHETIC_CLIPPING_AND_ONE_TO_ONE_MATCHING', 'model_inference_performed': False,
              'limitations': ['Released test split with supplied labels; exploratory only.',
                              'An unmatched prediction is unmatched relative to supplied GT; completeness is unverified.',
                              'No visibility stratification, tracking, world geometry, or official Track 1 equivalence.'],
              'results': results}
    return canonical({**report, 'semantic_sha256': digest(report)}) + b'\n'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run-name', required=True)
    args = parser.parse_args()
    require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}', args.run_name), 'Invalid run name')
    require(EVIDENCE.resolve(strict=True) == EVIDENCE and EVIDENCE.is_dir(), 'Unexpected evidence directory')
    target = EVIDENCE / f'scene074-diagnostic-{args.run_name}.json'
    require(not target.exists() and not target.is_symlink(), 'Existing diagnostic evidence will not be overwritten')
    wall_start, cpu_start = time.perf_counter(), time.process_time()
    encoded = run()
    with tempfile.NamedTemporaryFile(dir=EVIDENCE, prefix='.scene074-diagnostic-', delete=False) as stream:
        scratch = Path(stream.name)
    try:
        scratch.write_bytes(encoded)
        os.link(scratch, target)
    finally:
        scratch.unlink(missing_ok=True)
    print(json.dumps({'path': str(target), 'wall_seconds': time.perf_counter() - wall_start,
                      'cpu_seconds': time.process_time() - cpu_start, 'result_bytes': len(encoded),
                      'file_sha256': hashlib.sha256(encoded).hexdigest()}))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError) as error:
        sys.exit(str(error))
