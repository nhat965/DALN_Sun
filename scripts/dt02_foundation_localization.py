"""Audit Site03 publisher tracks and compare fixed footpoint rules offline."""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path
import sys
from time import perf_counter_ns

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from packages.spatial_foundation.recovery_camera import Camera
from scripts.dt02_foundation_geometry import read, report, stats
from scripts.dt02_foundation_samples import image, save

METHODS = ('baseline', 'screened', 'causal_median')

def audit(repo, replays, out):
    raw = repo/'datasets/raw/perceive/testcases/007_site03_sparse_tracks'
    path = raw/'ground-truth.json'
    source = read(path)
    manifest = read(raw/'manifest.json')
    meta = source['track_results']
    start, count, duration = (meta[k] for k in ('start-frame', 'frames', 'frame-duration'))
    assert manifest['scene-key'] == 'site03_scene03' and start == 0 and count == 500
    assert [meta['width'], meta['height'], meta['hist-sz'], meta['top-left']] == [90, 130, 0.1, [-6, -3]]
    annotated = set()
    summaries = []
    for track in meta['tracks']:
        frames = Counter(p[2] for p in track['path'])
        annotated |= set(frames)
        summaries.append({'publisherAnonymousId': track['id'], 'samples': len(track['path']),
            'firstIndex': min(frames), 'lastIndex': max(frames),
            'duplicateFrameRows': sum(i-1 for i in frames.values()),
            'missingWithinOwnSpan': sorted(set(range(min(frames), max(frames)+1)) - set(frames)),
            'unannotatedWithinSession': [i for i in range(start, start+count) if i not in frames],
            'gridOutOfRange': sum(not (0 <= x < meta['width'] and 0 <= y < meta['height']) for x,y,*_ in track['path']),
            'pathTupleLengths': sorted(set(map(len, track['path']))), 'trackKeys': sorted(track),
            'publisherHeightValue': track['height'], 'label': track['label']})
    checks = []
    for entry in manifest['videos']:
        data = read(replays/f"{entry['camera']}.json")
        assert data['siteId'] == 'site03' and data['sessionId'] == '007_site03_sparse_tracks'
        frames = data['frames']
        file_pts_errors = sum(row['index'] != i or row['pts'] != i*1024 for i, row in enumerate(frames))
        checks.append({'camera': entry['camera'], 'ptsMismatches': file_pts_errors, 'frameCount': len(frames),
                       'manifestFps': entry['fps'], 'manifestTimestampMatchesEpoch': entry['timestamp'] == manifest['epoch'],
                       'invalidDecodedFrames': data['evidence']['invalidFrameIndices']})
    report(out/'publisher-ground-truth-audit.json', {'provenance': 'real', 'source': '007_site03_sparse_tracks/ground-truth.json',
           'sha256': sha256(path.read_bytes()).hexdigest(), 'bytes': path.stat().st_size,
           'keys': sorted(source), 'trackResultsKeys': sorted(meta), 'grid': {'origin': meta['top-left'], 'dimensions': [meta['width'], meta['height']],
           'cellSizeMetres': meta['hist-sz'], 'conversion': 'world=[-6+0.1*gridX,-3+0.1*gridY,0], no cell-centre offset'},
           'frameStart': start, 'frames': count, 'publisherFrameDurationSeconds': duration,
           'endAlignmentDifferenceSeconds': (count-1)*abs(duration-1/15), 'fileChecks': checks,
           'tracks': summaries, 'framesWithNoPublisherAnnotation': sorted(set(range(start,start+count))-annotated),
           'cameraVisibilityOrCorrespondence': 'ABSENT_FROM_TRACK_RESULTS_AND_PATH', 'scope': 'Anonymous publisher track IDs, Site03 session only',
           'pointSemantics': 'Publisher histogram grid position with frame and ancillary fields; no independent measured shoe contact or image point',
           'physicalSynchronization': 'UNVERIFIED', 'physicalAccuracy': 'NOT_EVALUATED'})

def bottom(box):
    x, _, xx, y = box['xyxy']
    return [(x+xx)/2, y]

def screening(box, others):
    x1, y1, x2, y2 = box['xyxy']
    if x1 <= 8 or x2 >= 888 or y2 >= 664:
        return 'IMAGE_EDGE'
    # The last quarter of a box is only an occlusion warning. Static fixtures are not modelled.
    lower_band = y2 - (y2-y1)/4
    for other in others:
        if other is box:
            continue
        a, b, c, d = other['xyxy']
        if min(x2, c)-max(x1, a) >= .35*(x2-x1) and min(y2, d)-max(lower_band, b) >= .12*(y2-y1) and d >= y2:
            return 'BOX_OVERLAP'
    return None

def output(pixel, point):
    return {'pixel': list(pixel), 'world': list(point)} if pixel is not None and point is not None else None

def measure(camera, data, timings):
    estimates, histories = {}, {}
    for frame in data['frames']:
        frame_index = frame['index']
        for i, box in enumerate(frame['boxes']):
            local = box['localId']
            start = perf_counter_ns()
            baseline = output(bottom(box), box['floorPoint'])
            timings['baseline'].append((perf_counter_ns()-start)/1e6)
            start = perf_counter_ns()
            reason = screening(box, frame['boxes']) if baseline else 'NO_SEALED_PROJECTION'
            screened = baseline if reason is None else None
            timings['screened'].append((perf_counter_ns()-start)/1e6)
            start = perf_counter_ns()
            temporal = None
            if screened and local is not None:
                history = histories.get(local, [])
                history = [row for row in history if frame_index-row[0] <= 2]
                if history and history[-1][0] != frame_index-1:
                    history = []
                history.append((frame_index, screened['world']))
                histories[local] = history
                median = np.median([row[1] for row in history], axis=0)
                pixel = camera.project(median)[0] if len(history) > 1 else screened['pixel']
                temporal = output(pixel, median)
            elif local is not None:
                histories.pop(local, None)
            timings['causal_median'].append((perf_counter_ns()-start)/1e6)
            estimates[(frame_index, i)] = {'baseline': baseline, 'screened': screened, 'causal_median': temporal, 'reason': reason}
    return estimates

def match(anchor, boxes, anchors):
    x,y = anchor
    contains = [(i, box) for i, box in enumerate(boxes)
                if box['xyxy'][0] <= x <= box['xyxy'][2] and box['xyxy'][1] <= y <= box['xyxy'][3]]
    if len(contains) != 1:
        return None, 'NO_BOX_AT_ANCHOR' if not contains else 'AMBIGUOUS_BOXES'
    i, box = contains[0]
    xa, ya, xb, yb = box['xyxy']
    if sum(xa <= p <= xb and ya <= q <= yb for p,q in anchors) > 1:
        return None, 'BOX_COVERS_MULTIPLE_TORSO_ANCHORS'
    return i, 'MATCHED_UNIQUE_TORSO'

def comparison(rows):
    visible = [r for r in rows if r['annotation']['visibility'] == 'VISIBLE']
    matched = [r for r in rows if r['match'] == 'MATCHED_UNIQUE_TORSO']
    return {'annotations': len(rows), 'visibility': dict(Counter(row['annotation']['visibility'] for row in rows)),
            'matches': len(matched), 'visibleReferences': len(visible),
            'methods': {method: {
                'validAll': sum(r['methods'][method] is not None for r in rows),
                'unavailableAll': sum(r['methods'][method] is None for r in rows),
                'validOnVisible': sum(r['methods'][method] is not None for r in visible),
                'outputsOnUnobservable': sum(r['methods'][method] is not None and r['annotation']['visibility']=='UNOBSERVABLE' for r in rows),
                'visibleNativePixelError': stats([r['methods'][method]['pixelError'] for r in visible if r['methods'][method]]),
                'visibleSharedModelWorldDifferenceMetres': stats([r['methods'][method]['proxyDifference'] for r in visible
                      if r['methods'][method] and r['methods'][method]['proxyDifference'] is not None]),
                'visiblePixelOutlierCountAbove25': sum(r['methods'][method] is not None and r['methods'][method]['pixelError'] > 25 for r in visible),
                'sameSampleAsBaseline': stats([r['methods']['baseline']['pixelError'] for r in visible if r['methods'][method] and r['methods']['baseline']]),
            } for method in METHODS}}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('repo', type=Path)
    parser.add_argument('recovery', type=Path)
    parser.add_argument('replays', type=Path)
    parser.add_argument('out', type=Path)
    args = parser.parse_args()
    out = args.out
    audit(args.repo, args.replays, out)
    contract = read(args.recovery/'geometry/site03-calibration-contract.json')
    path = out/'footpoint-annotations.json'
    digest = sha256(path.read_bytes()).hexdigest()
    assert digest == (out/'footpoint-annotations.freeze.sha256').read_text(encoding='utf-8-sig').strip().lower()
    samples = read(path)['frames']
    timings, rows = defaultdict(list), []
    stability = {method: [] for method in METHODS}
    camera_ids = sorted(set(entry['camera'] for entry in samples))
    for camera_id in camera_ids:
        data = read(args.replays/f'{camera_id}.json')
        camera = Camera(contract, camera_id)
        predictions = measure(camera, data, timings)
        for method in METHODS:
            by_track = defaultdict(dict)
            for (frame, box_index), result in predictions.items():
                local = data['frames'][frame]['boxes'][box_index]['localId']
                if result[method] and local:
                    by_track[local][frame] = np.array(result[method]['world'])
            for track in by_track.values():
                stability[method].extend(float(np.linalg.norm(track[i]-2*track[i-1]+track[i-2]))
                    for i in sorted(track) if i-1 in track and i-2 in track)
        for sample in (row for row in samples if row['camera'] == camera_id):
            index = sample['frame']
            frame = data['frames'][index]
            assert frame['index'] == index and frame['pts'] == sample['pts']
            rgb = image(out/'person-frames'/f'{camera_id}-sensor0-f{index:06d}.png')
            boxes = frame['boxes']
            anchors = [row['anchor'] for row in sample['rows']]
            for entry in sample['rows']:
                box_index, status = match(entry['anchor'], boxes, anchors)
                baseline = predictions.get((index, box_index), {})
                reference = entry['foot']
                proxy = camera.ground(*reference) if reference else None
                computed = {}
                for method in METHODS:
                    value = baseline.get(method)
                    computed[method] = None if value is None else dict(value,
                        pixelError=float(np.linalg.norm(np.asarray(value['pixel'])-reference)) if reference else None,
                        proxyDifference=float(np.linalg.norm(np.asarray(value['world'])-proxy)) if proxy is not None else None)
                row = {'camera': camera_id, 'frame': index, 'pts': frame['pts'],
                       'split': sample['split'], 'imageSha256': sha256((out/'person-frames'/f'{camera_id}-sensor0-f{index:06d}.png').read_bytes()).hexdigest(),
                       'annotation': entry, 'match': status, 'frameBoxCount': len(boxes),
                       'matchedBox': boxes[box_index] if box_index is not None else None,
                       'screeningReason': baseline.get('reason'), 'referenceProxyWorld': proxy, 'methods': computed}
                rows.append(row)
                cv2.drawMarker(rgb, tuple(entry['anchor']), (75,220,255), cv2.MARKER_CROSS, 12, 2)
                if reference:
                    cv2.circle(rgb, tuple(reference), 6, (60,240,100), 2)
                if box_index is not None:
                    x1,y1,x2,y2 = np.rint(boxes[box_index]['xyxy']).astype(int)
                    cv2.rectangle(rgb,(x1,y1),(x2,y2),(255,170,80),2)
                if computed['baseline']:
                    cv2.drawMarker(rgb, tuple(np.rint(computed['baseline']['pixel']).astype(int)),
                                   (235,80,240), cv2.MARKER_DIAMOND, 15, 2)
            cv2.rectangle(rgb,(0,0),(895,26),(25,30,40),-1)
            cv2.putText(rgb,'Amber torso | Green reference | Blue match | Pink baseline estimate',
                        (8,18),0,.52,(245,245,245),1)
            save(out/'footpoint-overlays'/f'{camera_id}-f{index:06d}.png',rgb)

    result = {'provenance': 'reconstructed', 'annotationSHA256': digest,
              'semantics': 'VISIBLE foot contact reference can be a single sole during walking; bbox bottom midpoint is a distinct estimator.',
              'spatialError': 'Projected coordinate differences reuse the same calibrated publisher plane; physical error NOT_EVALUATED.',
              'poseEstimator': 'NOT_RUN_NO_QUALIFIED_LOCAL_POSE_MODEL', 'promotion': 'NO_CHANGE_TO_BASELINE',
              'screenedPolicy': 'Withhold valid bbox projection within 8 px of image lower/side edges or overlapping lower band of another box. Static furniture not observed by rule.',
              'temporalPolicy': 'Causal median current and two adjacent screened same-camera, same-ID world estimates. No gap filling or extrapolation.',
              'splits': {split: comparison([row for row in rows if row['split'] == split]) for split in ('development', 'held-out')},
              'all': comparison(rows), 'runtimeMillisecondsPerBoxIncremental': {k: stats(v) for k,v in timings.items()},
              'temporalSecondDifferenceMetresAcrossContiguousTriples': {k: stats(v) for k,v in stability.items()},
              'temporalNote': 'Descriptive stability only. Triplet eligibility varies, and the second difference includes real motion.',
              'rows': rows}
    report(out/'localization-evaluation.json', result)
    print('Held-out:', result['splits']['held-out'])
    print('All:', result['all'])

if __name__ == '__main__':
    main()
