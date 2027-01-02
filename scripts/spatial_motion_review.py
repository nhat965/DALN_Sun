"""Publish portable point samples and verify denominators without rerunning a held camera experiment."""
from __future__ import annotations

import json
import numpy as np

from packages.dataset_manifest.spatial_outputs import encode_json, output_root, publish
from packages.dataset_manifest.spatial_public_video import PIN, plan
from packages.shopmap.capture import digest, require
from packages.shopmap.review_export import revision
from packages.shopmap.walk_focus import PIN as FOCUS
from scripts.spatial_focus import REPORTS, PARENT, reference

DIGESTS = dict(motion_diagnostic="e4790e6d4db441f49f875bbde5ef4ba63486e168cedfa8f40224291b9058996a",
               motion_confirmation="b120b8affe70cab6e381e210ef26d27515ee02233f06ffca0fedbe32ddeb3506")


def checked(key):
    raw = (REPORTS / (key+".json")).read_bytes().replace(b"\r\n", b"\n")
    require(digest(raw) == DIGESTS[key], "STUDY_DIGEST")
    record = json.loads(raw)
    require(record["protocolLF"] == FOCUS and record["parentLF"] == PARENT, "FOCUS_REVISIONS")
    return record


def compact(key, trial, base, row):
    """Subsample point order only. Keep exact camera matrices and the original model-unit frame."""
    name = key+"-refit.json"
    expected = trial["artifacts"][name]
    path = output_root() / (expected["sha256"]+"-"+name)
    require(path.is_file() and not path.is_symlink() and path.stat().st_nlink == 1 and
            path.stat().st_size == expected["bytes"] <= 524288, "MOTION_GEOMETRY")
    data = path.read_bytes()
    require(digest(data) == expected["sha256"], "MOTION_VERSION")
    scene = json.loads(data)
    version = scene.pop("geometryVersion")
    source = base["source"]
    require(revision(scene) == version == trial["geometryVersion"] and scene["sessionId"] == key and
            scene["datasetId"] == source["datasetId"] and scene["storeId"] is None and
            scene["coordinateFrame"] == trial["coordinateFrame"] and
            scene["sourceReferences"] == [source["sourceChecksum"], PIN, source["scope"],
                                          *source["maskedGrayDigests"][::2]], "MOTION_SCOPE")
    require(scene["supportPlane"]["status"] == "UNAVAILABLE" and scene["floorEvidence"] is None and
            scene["bindingStatus"] == "UNBOUND" and not scene["scaleVerified"], "NO_FLOOR")
    # Verify the calibration pin from the camera records and exact input scope.
    keys = dict(zip(source["frames"][::2], source["maskedGrayDigests"][::2], strict=True))
    audit = []
    for c in scene["cameras"]:
        frame = int(c["imageId"].removeprefix("img-"))
        require(c["cameraId"] == f"view-{frame}" and c["resolution"] == [768, 432] and
                c["intrinsicSource"] == "ESTIMATED_INTRINSICS", "CAMERA_INPUT")
        audit.append([[source["scope"], c["imageId"], c["cameraId"], keys[frame], c["intrinsicSource"]],
                      c["intrinsicMatrix"], c["worldToCamera"]])
    require(revision(audit) == trial["calibrationVersion"] == scene["calibrationVersion"], "MOTION_CALIBRATION")
    samples = scene["cloud"]["samples"]
    n = min(384, len(samples))
    indices = np.linspace(0, len(samples)-1, n, dtype=int).tolist()
    scene["cloud"] = dict(displayed=n, columns=["x", "y", "z"], samples=[samples[i] for i in indices],
                          originalPoints=len(samples), originalIndices=indices)
    scene.update(parentGeometryVersion=version)
    scene["sourceReferences"].extend([FOCUS, expected["sha256"]])
    scene.update(geometryVersion=revision(scene))
    require(len(samples) == row["models"]["RESECTION"]["points"] and
            len(scene["cameras"]) == row["models"]["RESECTION"]["registered"], "MOTION_POINTS")
    return scene


def summary(baseline, row):
    result = {}
    for mode in ("WALK_ROOTSIFT", "GAUGE", "FOCAL", "RESECTION"):
        # The original failed clips recorded no candidate rows. Their tested
        # correspondence pools still count in the denominator, with no support.
        model = row["models"].get(mode)
        if not model:
            require(mode == "WALK_ROOTSIFT" or row["status"] == "NO_VALID_BASELINE", "MISSING_TRIAL")
            model = baseline
        s = model["check"]["separated"]
        require(s["probes"] == baseline["check"]["separated"]["probes"] and
                0 <= s["transferred"] <= s["assessed"] <= s["probes"], "MOTION_SCORE")
        result[mode] = dict(status="NOT_RUN" if mode != "WALK_ROOTSIFT" and
                            row["status"] == "NO_VALID_BASELINE" else row["status"],
                            probes=s["probes"], transferred=s["transferred"], assessed=s["assessed"],
                            triples=model["check"]["triples"], availableTriples=model["check"]["availableTriples"])
    return result


def run():
    study, diagnostics, held = reference(), checked("motion_diagnostic"), checked("motion_confirmation")
    require(study["protocolLF"] == PIN, "MOTION_PROTOCOL")
    result = dict(schemaVersion="spatial.motion.review.1", releaseState="RESEARCH_ONLY", bindingStatus="UNBOUND",
                  evidenceStatus="MAP_ONLY", scaleVerified=False, physicalAccuracy=None, protocolLF=PIN, focusLF=FOCUS,
                  studiesLF={**DIGESTS, "motion_results": PARENT}, clips={},
                  sampling="At most 384 equally spaced original landmark indices per scene. Full-precision transforms. "
                           "Separate per-clip optical frames. No source images, human tracks or physical dimensions.",
                  measure="20 primary images. Of 19 decoded intermediate frames, 18 seed three-image checks. "
                          "The middle projection is on a fitting image at spatially separated correspondences. "
                          "Unsolved triples remain in the all-slot denominator. PnP residuals cover train inliers only.")
    for c in plan()["clips"]:
        k = c["id"]
        trial = (diagnostics if c["split"] == "diagnostic" else held)["trials"][k]
        base = study["clips"].get(k, held["confirmation"])
        source = base["source"]
        require(source["sessionId"] == k and source["scope"] == trial["scope"] and
                len(set(source["maskedGrayDigests"])) == 39, "MOTION_RASTERS")
        row = trial["prefixes"][-1]
        score = summary(base["scores"]["WALK_ROOTSIFT"]["prefixes"][-1], row)
        item = dict(split=c["split"], metrics=score, sample=None)
        if row["status"] != "NO_VALID_BASELINE":
            item["sample"] = compact(k, trial, base, row)
        result["clips"][k] = item
    return result


if __name__ == "__main__":
    print(json.dumps(publish({"motion-review.json": encode_json(run())})))
