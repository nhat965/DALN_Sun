"""Versioned, non-metric review geometry. Export only supported samples and candidate floor cells."""
from __future__ import annotations

import base64
import json
from xml.sax.saxutils import escape
import numpy as np

from .capture import digest, require


def revision(data):
    return digest(json.dumps(data, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":")).encode())


def stable_voxels(groups, bounds, step=.1, minimum=3, limit=9000):
    """Count camera/frame support in discrete voxels. Require at least two timestamps within one sensor."""
    origin = np.array([*bounds[:2], -.5])
    shape = np.ceil((np.array([*bounds[2:], 3.5])-origin)/step).astype(int)
    require(np.prod(shape) < 2_000_000, "VOXEL_GRID_LIMIT")
    support = np.zeros(np.prod(shape), dtype=np.uint8)
    for group in groups:
        count = np.zeros_like(support)
        for row in group:
            ijk = np.floor((row.world-origin)/step).astype(np.int32)
            valid = ((ijk >= 0) & (ijk < shape)).all(axis=1)
            keys = np.ravel_multi_index(ijk[valid].T, shape)
            count += np.bincount(keys, minlength=len(count)) >= minimum
        support += count >= 2
    keys = np.flatnonzero(support)
    if len(keys) > limit:
        # Uniform deterministic sample across the bounded display range, not a density estimate.
        keys = keys[np.linspace(0, len(keys)-1, limit, dtype=int)]
    xyz = (np.array(np.unravel_index(keys, shape)).T+.5)*step + origin
    return dict(candidateVoxels=int(np.count_nonzero(support)), voxelSize=step, minPointsPerTime=minimum,
                minFramesPerCamera=2, displayed=len(keys), columns=["x", "y", "z", "cameras"],
                samples=[[*p, int(c)] for p, c in zip(np.round(xyz, 4).tolist(), support[keys])])


def build_review(scope, grid, cloud, cameras, source, frame, scale, calibration):
    body = dict(schemaVersion="spatial.review.v1", sourceMode="reconstructed", releaseState="RESEARCH_ONLY",
                evidenceStatus="MAP_ONLY", authorizationStatus="REVIEW_ONLY", bindingStatus="UNBOUND",
                scaleStatus=scale, scaleSource="PUBLISHER_CALIBRATION" if grid else "ESSENTIAL_BASELINE",
                scaleVerified=False, physicalAccuracy=None, physicalSyncVerified=False, coordinateFrame=frame,
                axes="dataset +Z up" if grid else "seed optical +Z forward, +Y down",
                measurementUnit="model_unit", calibrationVersion=calibration, sourceReferences=source,
                cameras=cameras, cloud=cloud, floorEvidence=grid, boundaries=None, walkableAreas=None,
                **scope)
    body["geometryVersion"] = revision(body)
    return body


def metadata(review):
    values = {k: review[k] for k in ("schemaVersion", "geometryVersion", "sourceMode", "scaleVerified",
                                   "scaleSource", "coordinateFrame", "calibrationVersion", "sourceReferences",
                                   "evidenceStatus", "measurementUnit", "axes", "datasetId", "storeId", "sessionId")}
    if "supportPlane" in review:
        values["supportPlane"] = review["supportPlane"]
    return values


def svg(review):
    grid = review["floorEvidence"]
    samples = np.array(review["cloud"]["samples"])[:, :3] if review["cloud"]["samples"] else np.empty((0, 3))
    plane = review.get("supportPlane")
    aligned = plane and plane["status"] == "SUPPORT_CANDIDATE"
    if aligned:
        require(not grid and plane["sourceFrame"] == review["coordinateFrame"], "SUPPORT_FRAME")
        transform = np.asarray(plane["sourceToSupport"])
        samples = samples @ transform[:, :3].T + transform[:, 3]
        cameras = np.array([transform @ np.asarray(c["cameraToWorld"])[:, 3] for c in review["cameras"]])
    title = ("Mặt phẳng ứng viên · Chưa xác nhận sàn" if aligned else
             "Hỗ trợ mặt sàn" if grid else "Chiếu đám mây lên XY cục bộ")
    if grid:
        x0, y0, x1, y1 = grid["bounds"]
    else:
        require(len(samples) > 0, "EMPTY_CLOUD")
        visible = np.vstack([samples, cameras]) if aligned else samples
        x0, y0 = visible[:, :2].min(axis=0)-.1
        x1, y1 = visible[:, :2].max(axis=0)+.1
    size = max(x1-x0, y1-y0)
    body = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {x1-x0:.6f} {y1-y0:.6f}">',
            '<title>SmartStore · MAP_ONLY · '+title+'</title>',
            '<metadata>'+escape(json.dumps(metadata(review), ensure_ascii=False))+'</metadata>',
            '<rect width="100%" height="100%" fill="#e8e7e4"/>']
    if grid:
        step = grid["cellSize"]
        for kind, fill in (("foreground", "#bdada4"), ("single", "#acc8da"), ("floor", "#27688b")):
            for y, a, b in grid[kind]:
                body.append(f'<rect x="{a*step:.4f}" y="{y1-y0-(1+y)*step:.4f}" width="{(b-a)*step:.4f}"'
                            f' height="{step:.4f}" fill="{fill}"/>')
        for c in review["cameras"]:
            x, y, _ = np.array(c["cameraToWorld"])[:3, 3]
            body.append(f'<circle cx="{x-x0:.4f}" cy="{y1-y:.4f}" r="{size/110:.4f}" fill="#572f90">'
                        f'<title>{escape(c["cameraId"])}</title></circle>')
    elif aligned:
        support = set(plane["supportIndices"])
        for idx, (x, y, _) in enumerate(samples):
            shade = "#d74612" if idx in support else "#668ca5"
            body.append(f'<circle cx="{x-x0:.6f}" cy="{y1-y:.6f}" r="{size/260:.6f}" fill="{shade}"/>')
        for c, (x, y, _) in zip(review["cameras"], cameras, strict=True):
            body.append(f'<circle cx="{x-x0:.6f}" cy="{y1-y:.6f}" r="{size/110:.6f}" fill="#492583">'
                        f'<title>{escape(c["cameraId"])}</title></circle>')
    else:
        for x, y, _ in samples:
            body.append(f'<circle cx="{x-x0:.6f}" cy="{y-y0:.6f}" r="{size/220:.6f}" fill="#27688b"/>')
    return ("\n".join(body+["</svg>"])+"\n").encode()


def gltf(review):
    """Right-handed glTF in model units. No texture, guessed walls, or fabricated floor rectangle."""
    buf = bytearray()
    views, accessors, primitives = [], [], []
    grid = review["floorEvidence"]

    def add(pts, mode):
        if not len(pts):
            return
        p = np.asarray(pts, dtype="<f4")
        coords = (p[:, [0, 2, 1]] * [1, 1, -1] if grid else p * [1, -1, -1]).astype("<f4")
        require(np.isfinite(coords).all(), "GLTF_POINTS")
        views.append(dict(buffer=0, byteOffset=len(buf), byteLength=coords.nbytes, target=34962))
        accessors.append(dict(bufferView=len(views)-1, componentType=5126, count=len(coords), type="VEC3",
                              min=coords.min(axis=0).tolist(), max=coords.max(axis=0).tolist()))
        primitives.append(dict(attributes=dict(POSITION=len(accessors)-1), mode=mode, material=0))
        buf.extend(coords.tobytes())

    add([row[:3] for row in review["cloud"]["samples"]], 0)
    if grid:
        mesh = []
        x0, y0, _, _ = grid["bounds"]
        d = grid["cellSize"]
        for y, a, b in grid["floor"]:
            p = [(x0+u*d, y0+v*d, 0) for u, v in ((a, y), (b, y), (b, y+1), (a, y+1))]
            mesh.extend([p[i] for i in (0, 1, 2, 0, 2, 3)])
        add(mesh, 4)
    frustum = []
    for camera in review["cameras"]:
        w, h = camera["resolution"]
        c2w, inv = np.array(camera["cameraToWorld"]), np.linalg.inv(camera["intrinsicMatrix"])
        center = c2w[:3, 3]
        corners = [center+.25*c2w[:3, :3] @ inv @ [u, v, 1] for u, v in ((0, 0), (w, 0), (w, h), (0, h))]
        for i, point in enumerate(corners):
            frustum.extend([center, point, point, corners[(i+1) % 4]])
    add(frustum, 1)
    require(len(buf), "EMPTY_GLTF")
    extras = dict(**metadata(review), presentationTransform="X,Z,-Y" if grid else "X,-Y,-Z",
                  frustumDepthModelUnits=.25, physicalValidation="UNVERIFIED")
    return dict(asset=dict(version="2.0", generator="SmartStore research", extras=extras),
                scene=0, scenes=[dict(nodes=[0])], nodes=[dict(mesh=0)], meshes=[dict(primitives=primitives)],
                accessors=accessors, bufferViews=views, materials=[dict(doubleSided=True,
                pbrMetallicRoughness=dict(baseColorFactor=[.29, .53, .78, 1.], metallicFactor=0))],
                buffers=[dict(byteLength=len(buf), uri="data:application/octet-stream;base64,"+
                              base64.b64encode(buf).decode())])
