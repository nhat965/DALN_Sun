"""Build an opt-in Site03 candidate from individually reprojection-checked evidence."""
import argparse
from hashlib import sha256
from html import escape
import json
from pathlib import Path
import sys

import cv2
import numpy as np

SCOPE = {"siteId": "site03", "sceneId": "site03_scene03", "sessionId": "007_site03_sparse_tracks",
         "coordinateFrame": "dataset_world", "unit": "metre"}


def read(path):
    return json.loads(path.read_bytes())


def dump(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def polygon_area(points):
    xy = np.asarray(points, float)
    return float(np.dot(xy[:, 0], np.roll(xy[:, 1], -1)) - np.dot(xy[:, 1], np.roll(xy[:, 0], -1))) / 2


def old_and_candidate_svg(path, objects, current):
    def polygon(xy, colour, title, solid=True):
        pts = " ".join(f"{x:.4f},{-y:.4f}" for x, y in xy)
        dash = "" if solid else ' stroke-dasharray=".12 .07"'
        return (f'<polygon points="{pts}" fill="{colour}" fill-opacity=".21" stroke="{colour}" '
                f'stroke-width=".045"{dash}><title>{escape(title)}</title></polygon>')
    draw = []
    for entry in objects:
        if not entry["coordinates"] or len(entry["coordinates"]) < 3:
            continue
        colour = "#368fa6" if entry["analysisQualified"] else "#818894"
        draw.append(polygon(entry["coordinates"], colour, "Baseline "+entry["label"], entry["analysisQualified"]))
    if current is not None:
        draw.append(polygon(current["coordinates"], "#e48623", "R01 candidate; two updated photo marks", False))
    markup = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6.3 -11 9.6 14.4" role="img" '
              'aria-label="Site03 baseline and candidate preview, dataset world metres">'
              '<rect x="-6.3" y="-11" width="9.6" height="14.4" fill="#f5f7fa"/>'
              '<text x="-6" y="-10.6" font-size=".24" font-family="sans-serif">Site03 · dataset_world metres</text>'
              '<text x="-6" y="-10.25" font-size=".17" font-family="sans-serif">'
              'Teal: baseline floor · Grey: baseline object · Orange: unqualified rug candidate</text>'
              '<defs><pattern id="grid" width="1" height="1" patternUnits="userSpaceOnUse">'
              '<path d="M1 0H0V1" fill="none" stroke="#cbd3de" stroke-width=".014"/></pattern></defs>'
              '<rect x="-6" y="-10" width="9" height="13" fill="url(#grid)" stroke="#cbd3de" stroke-width=".025"/>'
              + "".join(draw) + "</svg>\n")
    path.write_text(markup, encoding="utf-8")


def paint_edges(image, camera, points, colour):
    for a, b in zip(points, points[1:] + points[:1], strict=True):
        pixels = [camera.project([*((1-t)*np.asarray(a)+t*np.asarray(b)), 0])[0] for t in np.linspace(0, 1, 18)]
        for left, right in zip(pixels, pixels[1:]):
            if left is not None and right is not None:
                cv2.line(image, tuple(np.rint(left).astype(int)), tuple(np.rint(right).astype(int)), colour, 2, cv2.LINE_AA)


def main():
    parser = argparse.ArgumentParser()
    for name in ("repo", "inputs", "analysis", "recovery", "foundation", "structural", "out"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    sys.path.insert(0, str(args.repo))
    from packages.spatial_foundation.recovery_camera import Camera

    cv2.setNumThreads(2)
    args.out.mkdir(parents=True, exist_ok=True)
    geometry = args.recovery / "geometry"
    baseline = read(geometry / "spatial-model.json")
    meta = read(args.inputs / "manifest.json")
    contract_path = geometry / "site03-calibration-contract.json"
    if sha256(contract_path.read_bytes()).hexdigest() != meta["calibrationSHA256"]:
        raise ValueError("Site03 calibration input pin mismatch")
    contract = read(contract_path)
    cameras = {key: Camera(contract, key) for key in contract["scene"]["payload"]["bcam-keys"]}
    base_rug = next(item for item in baseline["objects"] if item["id"] == "R01")
    coords = [point[:] for point in base_rug["coordinates"]]
    marks = {row["id"]: row["observations"] for row in read(args.foundation/"geometry/landmark-catalog-with-source.json")["rows"]}
    checks = []
    # Selected existing R01 vertices 1 and 2 face the aisle. Use only the 1056 picks to move them.
    for vertex, identity, source_index, test_index in (
        (1, "R01-aisle-corner", 0, 1),
        (2, "R01-far-shelf-corner", 2, 0),
    ):
        source, test = [marks[identity][i] for i in (source_index, test_index)]
        world = cameras[source["camera"]].ground(*source["pixel"])
        if world is None:
            raise ValueError("R01 construction point outside the source model")
        old_xy = coords[vertex][:]
        old, _ = cameras[test["camera"]].project([*old_xy, 0])
        new, _ = cameras[test["camera"]].project(world)
        old_error = float(np.linalg.norm(np.asarray(old) - test["pixel"])) if old else None
        new_error = float(np.linalg.norm(np.asarray(new) - test["pixel"])) if new else None
        passed = new_error is not None and new_error <= 12 and (old_error is None or new_error + 3 < old_error)
        if passed:
            coords[vertex] = world[:2]
        checks.append({"landmark": identity, "vertex": vertex, "construction": source, "independentTarget": test,
                       "oldXY": old_xy, "newXY": world[:2], "oldProjected": old, "newProjected": new,
                       "oldErrorPx": old_error, "newErrorPx": new_error, "passedCandidateImageGate": passed})
    hull = cv2.convexHull(np.asarray(coords,np.float32))
    patch_valid = (all(row["passedCandidateImageGate"] for row in checks) and len(hull) == len(coords)
                   and polygon_area(coords) * polygon_area(base_rug["coordinates"]) > 0)
    patched = None
    if patch_valid:
        patched = {"id": "R01", "label": "Thảm tối · cạnh kiểm qua hai góc",
                   "type": "rug", "coordinates": coords, "heightMetres": None,
                   "geometryStatus": "MANUALLY_ANNOTATED", "analysisQualified": False}
    structural = read(args.structural / "structural-candidates.json")
    if structural["coordinateFrame"] != "dataset_world" or structural["unit"] != "metre":
        raise ValueError("Structural lines not in Site03 working frame")
    lines = [
        {"id": f"S01-edge-probe-{i+1}", "label": f"Đoạn khảo sát kệ trắng {i+1}",
         "points": np.round(item["worldEndPoints"], 5).tolist(),
         "qualification": "Ứng viên hai góc, chưa đo vật lý"}
        for i,item in enumerate(structural["segments"])
        if item["status"] == "DIAGNOSTIC_CANDIDATE_ONLY"
    ]
    depth_points = read(args.analysis / "depth-preview-points.json")
    depth_evidence = read(args.analysis / "depth-geometry-evaluation.json")
    if any(depth_evidence[key] != SCOPE[key] for key in SCOPE):
        raise ValueError("Depth evidence is not from Site03")
    package = {"schemaVersion": 1, "status": "AVAILABLE", "scope": SCOPE,
               "baseGeometryRevision": baseline["geometryRevision"], "revision": "site03-multiview-preview-v1",
               "provenance": "reconstructed", "objects": [patched] if patched else [],
               "points": depth_points, "lines": lines}
    dump(args.out/"multiview-diagnostic.json", package)
    dump(args.out/"spatial-model-baseline.json", baseline)
    changed = [{**row, **patched, "footprint": patched["coordinates"],
                "method": "TWO_CALIBRATED_IMAGE_MARKS_WITH_INDEPENDENT_CAMERA_PIXEL_CHECK",
                "evidence": checks, "intendedUse": "CANDIDATE_VISUALIZATION_ONLY",
                "uncertainty": {"status": "PARTIAL", "sources": ["UNKNOWN_PHYSICAL_GROUND_OFFSET", "TWO_FAR_VERTICES_FROM_BASELINE"]}}
               if patched and row["id"] == patched["id"] else row for row in baseline["objects"]]
    dump(args.out/"spatial-model-candidate.json",
         {**baseline, "geometryRevision": package["revision"], "baseGeometryRevision": baseline["geometryRevision"],
          "objects": changed, "candidateOnly": True, "physicalAccuracy": "NOT_EVALUATED"})
    old_and_candidate_svg(args.out/"floorplan-candidate.svg", baseline["objects"], patched)
    for check in checks:
        target = check["independentTarget"]
        row = next(row for row in meta["views"] if row["cameraId"] == target["camera"] and
                   row["sensorId"] == "sensor0" and row["frame"] == target["frame"])
        photo = (args.inputs/row["nativeImage"]).read_bytes()
        if sha256(photo).hexdigest() != target["sha256"]:
            raise ValueError("R01 target image no longer matches the independent annotation")
        image = cv2.imdecode(np.frombuffer(photo, np.uint8), cv2.IMREAD_COLOR)
        camera = cameras[target["camera"]]
        paint_edges(image, camera, base_rug["coordinates"], (231, 183, 72))
        if patched:
            paint_edges(image, camera, patched["coordinates"], (40, 172, 252))
        cv2.circle(image, tuple(target["pixel"]), 7, (110, 232, 126), 2, cv2.LINE_AA)
        cv2.rectangle(image, (0,0), (895,28), (36,43,55), -1)
        cv2.putText(image, "R01 | blue baseline | orange candidate | green independent photo mark",
                    (8,19), cv2.FONT_HERSHEY_SIMPLEX, .5, (240,245,250), 1)
        ok, data = cv2.imencode(".png",image)
        if not ok:
            raise ValueError("Candidate overlay encode failed")
        (args.out/f"{check['landmark']}-candidate-overlay.png").write_bytes(data.tobytes())
    result = {"scope": SCOPE, "reconstructionRevision": package["revision"], "updatedObjectIds": ["R01"] if patched else [],
              "oldSignedXYAreaMetresSquared": polygon_area(base_rug["coordinates"]),
              "previewSignedXYAreaMetresSquared": polygon_area(coords) if patched else None,
              "heldOutImageReprojection": checks, "analysisPromotion": "NONE", "physicalAccuracy": "NOT_EVALUATED",
              "unchangedDimensions": "R01 far edge remains approximate; wall, shelf heights, tables, seating and floor polygons unchanged.",
              "learnedUse": "Learned depth as an optional diagnostic layer; no learned depth alone used to set the R01 polygon.",
              "structuralLines": lines}
    dump(args.out/"candidate-revision-validation.json", result)
    print(json.dumps({"acceptedPreview": bool(patched), "points": len(depth_points), "lines": len(lines),
                      "errors": [(c["oldErrorPx"],c["newErrorPx"]) for c in checks]}, indent=2))

if __name__ == "__main__":
    main()
