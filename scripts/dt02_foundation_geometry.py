"""Site03 reconstruction experiments. Fixed-calibration pixel evidence only."""
import argparse
from collections import defaultdict
from hashlib import sha256
from html import escape
import json
from pathlib import Path
import sys

import cv2
import numpy as np
from scipy.optimize import least_squares

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from packages.calibration.camera_models import CameraModelError, Polynomial8Model
from packages.calibration.verification import _sensor1_from_sensor0, world_ray_from_encoded_pixel
from packages.spatial_foundation.recovery_camera import Camera, SCALE
from scripts.dt02_foundation_samples import image, save


def read(path):
    return json.loads(path.read_bytes())

def report(path, payload):
    path.write_text(json.dumps(payload, indent=2, allow_nan=False) + '\n', encoding='utf-8')

def angle(rays):
    return max((float(np.degrees(np.arccos(np.clip(np.dot(a[1], b[1]), -1, 1))))
                for i, a in enumerate(rays) for b in rays[i+1:]), default=0.0)

def fit_world(rays, ground):
    matrices = np.asarray([np.eye(3) - np.outer(d, d) for _, d in rays])
    origins = np.array([o for o, _ in rays])
    matrix = matrices.reshape(-1, 3)
    target = np.einsum('nij,nj->ni', matrices, origins).flatten()
    solution, _, rank, _ = np.linalg.lstsq(matrix[:, :2] if ground else matrix, target, rcond=None)
    if rank != (2 if ground else 3):
        return None
    point = np.append(solution, 0.0) if ground else solution
    return point if all(np.dot(point - o, d) > 0 for o, d in rays) else None

def projection(models, mark, world):
    model, pose = models[mark['camera'], mark['sensor']]
    local = pose.inverse().transform_point(world)
    if local[2] <= 0:
        return None
    try:
        pixel = model.project(local) / SCALE
        return pixel.tolist() if np.all((pixel >= 0) & (pixel < [896, 672])) else None
    except CameraModelError:
        return None

def ray(contract, obs, jitter=None):
    pixel = np.array(obs['pixel'], float)
    if jitter is not None:
        pixel += jitter
    if not np.all((pixel >= 0) & (pixel < [896, 672])):
        return None
    pixel[0] += 896 * obs['sensor']
    result = world_ray_from_encoded_pixel(contract, obs['camera'], pixel.tolist())
    if result['status'] == 'VALID_RAY':
        return np.asarray(result['origin_world']), np.asarray(result['direction_world'])
    return None

def stats(values):
    return {'n': len(values), 'median': float(np.median(values)), 'p95': float(np.percentile(values, 95)),
            'maximum': float(np.max(values))} if len(values) else {'n': 0}

def area(points):
    x, y = points.T
    return abs(float(x @ np.roll(y, -1) - y @ np.roll(x, -1))) / 2

def mark_pixel(frame, pixel, color, number):
    if pixel is None:
        return
    p = tuple(np.rint(pixel).astype(int))
    cv2.circle(frame, p, 5, color, 2)
    cv2.putText(frame, str(number), (p[0]+6, p[1]+13), 0, .46, color, 2)

def floorplan(path, baseline, patches, rectangle):
    def polygon(coordinates, color, label, dashed=False):
        points = ' '.join(f'{x:.5f},{-y:.5f}' for x, y in coordinates)
        dash = ' stroke-dasharray=".09 .05"' if dashed else ''
        return (f'<polygon points="{points}" fill="{color}" fill-opacity=".23" stroke="{color}" '
                f'stroke-width=".035"{dash}><title>{escape(label)}</title></polygon>')

    drawing = []
    for obj in baseline['objects']:
        coords = obj['coordinates']
        if coords and len(coords) >= 3:
            color = '#2e9cad' if obj['analysisQualified'] else '#596777'
            drawing.append(polygon(coords, color, f"Baseline {obj['id']}: {obj['label']}", not obj['analysisQualified']))
    for patch in patches:
        if patch['coordinates'] is not None:
            drawing.append(polygon(patch['coordinates'], '#226ee0', 'Unqualified visible floor patch from '+patch['camera'], True))
    if rectangle:
        drawing.append(polygon(rectangle['coordinates'], '#ae5209', 'R02 failed exploratory fit', True))
    path.write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6.35 -11.3 9.7 14.7" role="img" '
                    'aria-label="Site03 working bounds, baseline and unqualified proposals">'
                    '<rect x="-6.35" y="-11.3" width="9.7" height="14.7" fill="#f4f7fb"/>'
                    '<text x="-6" y="-10.8" font-size=".25" font-family="sans-serif" fill="#17273a">Site03 / dataset_world metres</text>'
                    '<text x="-6" y="-10.42" font-size=".19" font-family="sans-serif" fill="#17273a">'
                    'Teal: baseline floor | Grey: baseline objects | Blue: candidate floor | Ochre: failed rug fit</text>'
                    '<defs><pattern id="m" width="1" height="1" patternUnits="userSpaceOnUse">'
                    '<path d="M 0 1 V 0 H 1" fill="none" stroke="#bdc8d3" stroke-width=".018"/></pattern></defs>'
                    '<rect x="-6" y="-10" width="9" height="13" fill="url(#m)" stroke="#bdc8d3" stroke-width=".024"/>'
                    + ''.join(drawing) + '</svg>', encoding='utf-8')

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('recovery', type=Path)
    parser.add_argument('out', type=Path)
    args = parser.parse_args()
    recovery, out = args.recovery, args.out
    geometry = recovery/'geometry'
    contract = read(geometry/'site03-calibration-contract.json')
    baseline = read(geometry/'spatial-model.json')
    annotations = read(out/'landmark-annotations.json')
    assert baseline['scope']['siteId'] == 'site03' and baseline['scope']['coordinateFrame'] == 'dataset_world'
    models = {}
    for asset in contract['calibrations']:
        camera = Camera(contract, asset['camera_id'])
        models[asset['camera_id'], 0] = camera.model, camera.pose
        models[asset['camera_id'], 1] = (Polynomial8Model.from_publisher_json(asset['payload']['sensor1']),
                                          _sensor1_from_sensor0(asset['payload']).then(camera.pose))
    rng = np.random.default_rng(208)
    results, by_camera, by_object, overlays = [], defaultdict(list), defaultdict(list), {}
    for number, row in enumerate(annotations['rows'], 1):
        obs = row['observations']
        for mark in obs:
            name = f"{mark['camera']}-sensor{mark['sensor']}-f{mark['frame']:06d}.png"
            source = recovery/'camera/camera-frames'/name
            mark['source'] = f'prior-recovery/camera/camera-frames/{name}'
            mark['sha256'] = sha256(source.read_bytes()).hexdigest()
            if mark['pixel']:
                key = (mark['camera'], mark['sensor'], mark['frame'])
                if key not in overlays:
                    overlays[key] = image(source)
                mark_pixel(overlays[key], mark['pixel'], (70, 220, 250), number)

        all_rays = [(mark, ray(contract, mark)) for mark in obs if mark['pixel']]
        allowed = [(mark, direction) for mark, direction in all_rays if direction is not None]
        ground = row['type'] == 'ground'
        # For independent IDs, infer each point from the first rig only, then predict other rigs.
        # Mark the same-rig second observation as a check for ground, where one ray suffices.
        hold = row['split'] in ('held-out', 'repeat')
        if hold and allowed:
            anchors = allowed[:1] if ground else [item for item in allowed if item[0]['camera'] == allowed[0][0]['camera']]
        else:
            anchors = allowed if row['split'] == 'construction' else []
        rays = [direction for _, direction in anchors]
        opening = angle(rays)
        world = fit_world(rays, ground) if rays and (ground or opening >= 1.5) else None
        reasons = []
        if row['split'] == 'rejected':
            reasons.append('CORRESPONDENCE_OR_VISIBILITY_REJECTED')
        if world is None:
            reasons.append('INSUFFICIENT_VALID_RAYS_ANGLE_OR_POSITIVE_DEPTH')
        if world is not None and (not (-6 <= world[0] <= 3 and -3 <= world[1] <= 10) or not (-.05 <= world[2] <= 4)):
            reasons.append('OUTSIDE_BOUNDED_EXPERIMENT')
        uncertainty = []
        if world is not None:
            for _ in range(48):
                noisy = [ray(contract, mark, rng.normal(0, mark['uncertaintyPx'], 2)) for mark, _ in anchors]
                if all(direction is not None for direction in noisy):
                    trial = fit_world(noisy, ground)
                    if trial is not None:
                        uncertainty.append(float(np.linalg.norm(world-trial)))
        validation = []
        for mark, valid in all_rays:
            pixel = projection(models, mark, world) if world is not None else None
            residual = float(np.linalg.norm(np.array(pixel)-mark['pixel'])) if pixel is not None else None
            used = any(mark is anchor for anchor, _ in anchors)
            independent = hold and not used and bool(anchors) and mark['camera'] != anchors[0][0]['camera']
            validation.append({'camera': mark['camera'], 'sensor': mark['sensor'], 'frame': mark['frame'],
                               'predictedPixel': pixel, 'pixelResidual': residual, 'rayValid': valid is not None,
                               'usedToInferDiagnosticPoint': used, 'crossRigHeldOut': independent})
            if residual is not None:
                mark_pixel(overlays[mark['camera'], mark['sensor'], mark['frame']], pixel, (245, 85, 230), number)
                if independent and row['split'] == 'held-out':
                    by_camera[mark['camera']].append(residual)
                    by_object[row['objectId']].append(residual)
        anchor_errors = [r['pixelResidual'] for r in validation if r['usedToInferDiagnosticPoint']]
        if anchor_errors and any(v is None or v > 12 for v in anchor_errors):
            reasons.append('ANCHOR_RESIDUAL_EXCEEDS_12PX_OR_NOT_PROJECTABLE')
        cross = [r for r in validation if r['crossRigHeldOut']]
        if hold and not cross:
            reasons.append('NO_INDEPENDENT_RIG_HOLDOUT')
        if any(r['pixelResidual'] is None or r['pixelResidual'] > max(12, 2 * mark['uncertaintyPx'])
               for r, (mark, _) in zip(validation, all_rays) if r['crossRigHeldOut']):
            reasons.append('HELD_OUT_CORRESPONDENCE_OR_FIT_FAILED')
        results.append({'id': row['id'], 'objectId': row['objectId'], 'split': row['split'], 'worldMetres': None if world is None else world.tolist(),
                        'openingAngleDeg': opening, 'markerNoiseSensitivityMetres': stats(uncertainty),
                        'uncertaintyLimit': 'Perturbed image picks only. Calibration and actual floor plane uncertainty excluded.',
                        'rejections': reasons, 'observations': validation})
    index = {row['id']: row for row in results}
    keys = ['R02-left-shelf-corner', 'R02-right-shelf-corner', 'R02-left-sofa-corner']
    rectangle = None
    if all(index[k]['worldMetres'] is not None for k in keys):
        xy = np.array([index[k]['worldMetres'][:2] for k in keys])
        def rectangle_vertices(parameters):
            x, y, theta, length, width = parameters
            u, v = np.array([np.cos(theta), np.sin(theta)]), np.array([-np.sin(theta), np.cos(theta)])
            origin = np.array([x, y])
            return np.array([origin, origin + length*u, origin + width*v, origin + length*u + width*v])
        a, b = xy[1]-xy[0], xy[2]-xy[0]
        initial = [*xy[0], float(np.arctan2(a[1], a[0])), float(np.linalg.norm(a)),
                   float(np.clip(np.cross(np.append(a, 0), np.append(b, 0))[2]/np.linalg.norm(a), -4, 4))]
        # Optimize observable corners only. Fourth corner remains design extrapolation.
        def reprojection_error(parameters):
            corners = rectangle_vertices(parameters)
            errors = []
            for xy_world, key in zip(corners[:3], keys, strict=True):
                for mark in next(row for row in annotations['rows'] if row['id'] == key)['observations']:
                    projected = projection(models, mark, [*xy_world, 0])
                    errors.extend((np.asarray(projected)-mark['pixel'])/mark['uncertaintyPx'] if projected is not None else [100, 100])
            return errors
        solution = least_squares(reprojection_error, initial, loss='soft_l1', max_nfev=70)
        vertices = rectangle_vertices(solution.x)[[0, 1, 3, 2]]
        rectangle = {'objectId': 'R02', 'provenance': 'reconstructed', 'geometryStatus': 'APPROXIMATE',
                     'method': 'three hand-marked rug corners, soft-L1 fixed-calibration pixel fit; fourth corner extrapolated',
                     'fitConverged': bool(solution.success), 'weightedResidual': stats(np.abs(solution.fun)),
                     'coordinates': vertices.tolist(), 'areaMetresSquared': area(vertices), 'heightMetres': None,
                     'analysisQualified': False, 'footprintQualification': 'UNQUALIFIED_RESIDUALS_AND_MISSING_FOURTH_CORNER',
                     'heightQualification': 'NOT_APPLICABLE'}
    patches = []
    for camera, frame, pixels in [
        ('C0001020_v1', 400, [(191,287),(300,269),(326,355),(192,372)]),
        ('C0001025_v1', 400, [(142,414),(213,429),(178,515),(146,488)]),
        ('C0001029_v2', 400, [(306,476),(418,391),(503,443),(405,525)]),
        ('C0001053_v5', 400, [(158,325),(323,328),(311,423),(166,419)]),
        ('C0001055_v4', 45, [(290,305),(376,246),(399,284),(371,343)]),
        ('C0001056_v2', 89, [(533,278),(633,269),(646,336),(537,335)]),
    ]:
        marks = [{'camera': camera, 'sensor': 0, 'pixel': p} for p in pixels]
        rays = [ray(contract, mark) for mark in marks]
        points = [fit_world([item], True) for item in rays if item is not None]
        xy = np.array([point[:2] for point in points if point is not None])
        valid = len(xy) == len(pixels) and all(-6 <= x <= 3 and -3 <= y <= 10 for x, y in xy)
        patches.append({'camera': camera, 'frame': frame, 'pts': frame*1024, 'sensor': 0, 'imagePolygon': pixels,
                        'status': 'VISIBLE_FLOOR_Z0_CANDIDATE' if valid else 'UNPROJECTABLE',
                        'coordinates': xy.tolist() if valid else None, 'areaMetresSquared': area(xy) if valid else None,
                        'analysisQualified': False, 'provenance': 'reconstructed',
                        'limit': 'One view per polygon. Verify cross-view agreement, obstruction and counter area before promotion.'})
        name = f'{camera}-sensor0-f{frame:06d}.png'
        key = (camera, 0, frame)
        if key not in overlays:
            overlays[key] = image(recovery/'camera/camera-frames'/name)
        cv2.polylines(overlays[key], [np.asarray(pixels)], True, (245, 180, 70), 2)

    for (cam, sensor, frame), rgb in overlays.items():
        if rectangle and cam in ('C0001025_v1', 'C0001053_v5', 'C0001029_v2'):
            mark = {'camera': cam, 'sensor': sensor}
            vertices = rectangle['coordinates']
            for a, b in zip(vertices, vertices[1:]+vertices[:1]):
                pixels = [projection(models, mark, [*(np.array(a)*(1-t)+np.array(b)*t), 0])
                          for t in np.linspace(0, 1, 13)]
                for xy, uv in zip(pixels, pixels[1:]):
                    if xy is not None and uv is not None:
                        cv2.line(rgb, tuple(np.rint(xy).astype(int)), tuple(np.rint(uv).astype(int)), (60, 120, 235), 2)
        cv2.rectangle(rgb, (0, 0), (895, 25), (25, 30, 40), -1)
        cv2.putText(rgb, 'Amber: pick   Pink: projection   Blue: floor candidate   Orange: rug fit',
                    (8, 18), 0, .48, (243, 243, 243), 1)
        save(out/'geometry-overlays'/f'{cam}-sensor{sensor}-f{frame:06d}.png', rgb)

    passed = [r['id'] for r in results if r['split'] == 'held-out' and not r['rejections']]
    report(out/'landmark-catalog-with-source.json', annotations)
    report(out/'reprojection-results.json', {'provenance': 'reconstructed', 'physicalAccuracy': 'NOT_EVALUATED',
            'landmarks': results, 'heldOutPassingUniqueNewIds': passed,
            'crossRigHeldOutPixelsByCamera': {key: stats(v) for key, v in by_camera.items()},
            'crossRigHeldOutPixelsByObject': {key: stats(v) for key, v in by_object.items()}})
    baseline_area = sum(area(np.array(obj['coordinates'])) for obj in baseline['objects'] if obj['type']=='walkable_region' and obj['analysisQualified'])
    baseline_union = read(geometry/'geometry-revision-summary.json')['visibleFloorUnionApproxMetres2']
    report(out/'candidate-geometry.json', {'provenance': 'reconstructed', 'baseRevision': baseline['geometryRevision'],
           'coordinateFrame': 'dataset_world', 'units': 'metre', 'plane': 'publisher z=0 proxy', 'analysisChanges': [],
           'baselineFloorRegions': len(baseline['observedFloorRegions']), 'baselineSummedPolygonAreaMetresSquared': baseline_area,
           'baselineUnionApproxMetresSquaredFromDT02': baseline_union,
           'candidateFloorPatches': patches, 'candidateLightRug': rectangle,
           'qualification': {'S01': 'FOOTPRINT_AND_HEIGHT_UNQUALIFIED', 'F01': 'FOOTPRINT_AND_HEIGHT_UNQUALIFIED',
           'F03': 'SINGLE_RIG_SEAT_EDGE_ONLY', 'D03': 'FOOTPRINT_AND_HEIGHT_UNQUALIFIED',
           'W01': 'NO_CONFIRMED_WALL_BASE_ADDITION', 'R02': 'PREVIEW_ONLY'}})
    floorplan(out/'floorplan-candidate.svg', baseline, patches, rectangle)
    print('Unique new cross-rig held-out IDs passing the pixel gates:', passed)
    print('Baseline summed floor polygon area:', baseline_area)
    print('Valid floor patch count:', sum(patch['coordinates'] is not None for patch in patches))
    print('Rug candidate:', rectangle)

if __name__ == '__main__':
    main()

