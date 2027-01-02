"""Perturbation and delivery of image-assisted display geometry in a local gauge."""
from copy import deepcopy
from collections import Counter
import numpy as np

from .capture import require, stats
from .display_bundle import fit_display, observations
from .display_support import transfer, floor_votes
from .sparse_sfm import camera_record
from .review_export import revision


def sensitivity(fitted, views, cfg):
    limits = cfg["limits"]
    n, jitter = limits["noisyRefits"], limits["jitterPx"]
    require(1 <= n <= 64 and 0 < jitter <= 5, "DISPLAY_REFITS")
    rng = np.random.default_rng(limits["seed"])
    errors, shifts, rails, failed = [], [], [], Counter()
    # Query the nine locations of a 3x3 lattice at mid-bay and visible heights.
    stationary = np.array([[x, z, 1.] for x in (.1, .5, .9)
                           for z in (0., fitted.heights[1], (fitted.heights[-1]+fitted.heights[1])/2)])
    p = stationary @ fitted.matrices()[0].T
    uv = p[:, :2]/p[:, 2:]
    size = cfg["resolution"]
    uv = uv[(p[:, 2] > 0) & np.all((uv >= 0) & (uv < size), axis=1)]
    stable = transfer(fitted.matrices(), 0, 1, uv, size) if len(uv) else None
    for _ in range(n):
        shifted = deepcopy(views)
        for view in shifted:
            for name, data in view.items():
                view[name] = data+rng.uniform(-jitter, jitter, size=np.shape(data))
        try:
            candidate, _ = fit_display(shifted, fitted.k, limits)
        except (ValueError, np.linalg.LinAlgError) as exc:
            failed[str(exc)] += 1
            continue
        shifts.append(np.linalg.norm(candidate.centers-fitted.centers, axis=1))
        rails.append(abs(candidate.heights[1]-fitted.heights[1]))
        if stable is not None:
            other = transfer(candidate.matrices(), 0, 1, uv, size)
            distances = np.linalg.norm(stable-other, axis=1)
            errors.extend(distances[np.isfinite(distances)])
    return dict(attempted=n, successful=len(rails), failures=dict(failed), perturbationPx=jitter,
                centerShiftWidths=stats(shifts), maxCenterShiftWidths=float(np.max(shifts)) if shifts else None,
                meanCenterShiftWidths=float(np.mean(shifts)) if shifts else None,
                railShiftWidths=stats(rails), probeSlots=n*len(uv), transferShiftPx=stats(errors))


def face_geometry(fitted, views, images, ids, labels, cfg, pin):
    """Compact portable artifact. No pixels, colors, stock, guessed depth or store boundary."""
    refs = [pin, cfg["parents"]["floor_screen"], cfg["parents"]["reconstruction_results"],
            *[v.source_hash for v in images]]
    calibration = revision([pin, fitted.poses.tolist(), fitted.k.tolist(), refs])
    frame = "display:"+calibration
    cameras = []
    for v, e, spec, line, label in zip(images, fitted.poses, views, fitted.lines(), ids, strict=True):
        points = observations(spec)
        errors = np.abs(np.einsum("ijk,ik->ij", points, line[:len(points)]))
        record = camera_record(v, e, errors, frame, calibration, "USER_ASSISTED_RELATIVE_POSE")
        cameras.append(dict(**record, label=label, sourceChecksum=v.source_hash,
                            residualKind="NORMAL_TO_ANNOTATED_LINE_PX"))
    faces = []
    for j, (lo, hi) in enumerate(zip(fitted.heights[:-1], fitted.heights[1:], strict=True)):
        for i, (a, b) in enumerate(zip(fitted.columns[:-1], fitted.columns[1:], strict=True)):
            poly = [[a, 0., lo], [b, 0., lo], [b, 0., hi], [a, 0., hi]]
            projections = []
            for cam, model, pose in zip(images, fitted.k, fitted.poses, strict=True):
                q = np.column_stack([poly, np.ones(4)]) @ (model @ pose).T
                require((q[:, 2] > 0).all(), "DISPLAY_FACE_DEPTH")
                uv = q[:, :2]/q[:, 2:]
                in_image = int(np.sum(np.all((uv >= 0) & (uv < cfg["resolution"]), axis=1)))
                projections.append(dict(cameraId=cam.camera_id, pixelVertices=uv.tolist(),
                                        cornersInRaster=in_image, visibility="NOT_ASSESSED"))
            faces.append(dict(id=f"bay-{i+1}-band-{j+1}", bay=i+1, band=j+1, vertices=poly, projections=projections,
                              geometryClass="RECONSTRUCTED_GEOMETRY", compartmentId=None, productId=None,
                              inventoryBinding="UNBOUND", availability="UNKNOWN", shelfOnHand=None))
    grid = floor_votes(fitted, labels, cfg["floor"])
    scene = dict(schemaVersion="shopmap.display.geometry.1", reconstructionVersion=cfg["schemaVersion"],
                 sessionId=cfg["sessionId"], datasetId=cfg["datasetId"], storeId=cfg["storeId"],
                 sourceMode="reconstructed", sourceReferences=refs, authorizationStatus="REVIEW_ONLY",
                 calibrationVersion=calibration, coordinateFrame=frame, scaleStatus="RELATIVE_SCALE",
                 scaleSource="DISPLAY_WIDTH_GAUGE", scaleVerified=False, measurementUnit="model_unit",
                 axes="X_RIGHT_Y_INTO_DISPLAY_Z_UP", origin="BOTTOM_LEFT_FRONT",
                 physicalAccuracy=None, physicalSyncVerified=False, releaseState="RESEARCH_ONLY",
                 evidenceStatus="MAP_ONLY", bindingStatus="UNBOUND", depth=None, floorId=None,
                 floorAssumption="ORTHOGONAL_PLANE_THROUGH_BOTTOM_EDGE",
                 width=1, dividers=fitted.columns.tolist(), levels=fitted.heights.tolist(),
                 faces=faces, cameras=cameras, floor=grid, confidence=None)
    scene["geometryVersion"] = revision(scene)
    return scene
