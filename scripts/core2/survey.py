"""M04 · Kiểm phiếu mốc XY theo đúng khóa bản dựng, không tự động thay bản đồ."""
import argparse
from copy import deepcopy
import json
from pathlib import Path

import numpy as np

from packages.core2 import survey
from packages.shopmap import survey_check
from scripts.core2 import runtime


def fixture():
    """Bộ hiệu chuẩn giả lập có các điểm kiểm độc lập."""
    k = np.array([[360., 0., 320.], [0., 360., 240.], [0., 0., 1.]])
    cameras = []
    for i, cx in enumerate([1., 4.]):
        h = k @ np.array([[1., 0., -cx], [0., -1., 2.], [0., 0., 6.]])
        cameras.append(dict(camera_id="synthetic-"+str(i),
                            camera_parameters=dict(floor_to_pixel=h.tolist(), image_space="shopmap_input",
                                                   resolution=[640, 480])))
    scene = dict(provenance="synthetic", validation_status="MAP_ONLY", scale_verified=False,
                 store_id="synthetic-shop", map_version="a"*64, calibration_version="b"*64,
                 coordinate_system=dict(axes="X_RIGHT_Y_BACK_Z_UP", frame_id="shopmap:"+"a"*64),
                 floor_geometry=dict(width=5., depth=4.), cameras=cameras, measurement_unit="m")
    form = dict(version="survey-xy-v1", scope=survey_check.scope_of(scene), measurement_source="synthetic",
                survey_frame="independent-synthetic-xy", independent=True, unit="m", max_error_m=.06,
                max_error_px=2., marks=[])
    for i, (x, y) in enumerate([(.2, .2), (4., .2), (2., 3.7), (.5, 3.6), (3.7, 3.4), (2., .4),
                                (2.6, 2.4), (4.4, .4)]):
        pixels = {}
        for c in cameras:
            uv = np.array(c["camera_parameters"]["floor_to_pixel"]) @ [x, y, 1.]
            pixels[c["camera_id"]] = (uv[:2]/uv[2]).tolist()
        form["marks"].append(dict(id=f"M{i}", support="observed", map_xy=[x, y], pick_error=.005,
                                  measure_error_m=.004, pixels=pixels, split="fit" if i < 3 else "check",
                                  survey_xy_m=[8.-1.25*y, 1.25*x-2.]))
    return scene, form


def simulations():
    scene, form = fixture()
    good = survey.check(scene, form)
    candidate = good["candidate"]
    if (good["status"] != "REVIEW_ONLY" or abs(candidate["scale"]-1.25) > 1e-10
            or not np.allclose(candidate["rotation"], [[0., -1.], [1., 0.]])
            or not np.allclose(candidate["shift"], [8., -2.]) or good["check"]["xyMeters"]["max"] > 1e-10):
        raise ValueError("Khác biến đổi tổng hợp")
    cases = {}
    for case in ("warp", "pixel", "duplicate", "reflection", "collinear", "wrongStore", "self"):
        edited = deepcopy(form)
        rows = edited["marks"]
        if case == "warp":
            rows[-1]["survey_xy_m"][1] += .20
        elif case == "pixel":
            rows[-1]["pixels"]["synthetic-1"][1] += 12.
        elif case == "duplicate":
            rows[-1]["map_xy"] = rows[0]["map_xy"]
        elif case == "reflection":
            for m in rows:
                m["survey_xy_m"][0] *= -1
        elif case == "collinear":
            rows[2]["map_xy"][1] = .2
        elif case == "wrongStore":
            edited["scope"]["store_id"] = "elsewhere"
        else:
            edited["independent"] = False
        try:
            result = survey.check(scene, edited)
        except ValueError as exc:
            if case in ("warp", "pixel"):
                raise
            cases[case] = dict(status="INVALID", reason=str(exc))
        else:
            if (case not in ("warp", "pixel") or result["status"] != "OUTSIDE_TOLERANCE"
                    or result["candidate"] != candidate):
                raise ValueError("Chấp nhận nhầm mẫu âm hoặc rò mốc")
            cases[case] = result
    return dict(asset="synthetic", expected=good, rejected=cases), form


def run(root, pin, output, path=None):
    seal = runtime.verify(root/"seal.json", pin)
    scene = runtime.verify(root/"map.json", seal["files"]["map.json"])
    if (seal["release"] is not False or survey_check.scope_of(scene) != seal["scope"]
            or runtime.pin(root/"geometry.npz") != seal["files"]["geometry.npz"]):
        raise ValueError("Bản dựng lệch phiên")
    config = dict(input=pin, tool=runtime.pin(Path(__file__)), survey=runtime.pin(Path(survey.__file__)),
                  scope=runtime.pin(Path(survey_check.__file__)), form=None if not path else runtime.pin(path))
    form = None if not path else runtime.verify(path, config["form"])
    with np.load(root/"geometry.npz", allow_pickle=False) as arrays:
        result = survey.check(scene, form, arrays=arrays)
    sample, example = simulations()
    output.mkdir(exist_ok=False, parents=True)
    template = dict(version="survey-xy-v1", scope=seal["scope"], measurement_source="real",
                    survey_frame=None, unit="m", independent=False, max_error_m=None, max_error_px=None, marks=[])
    paths = {k: runtime.write(output/k, v) for k, v in (
        ("template.json", template), ("example-synthetic.json", example), ("simulation.json", sample),
        ("assessment.json", result))}
    print(result["status"], "synthetic", sample["expected"]["check"]["xyMeters"], len(sample["rejected"]))
    print(runtime.write(output/"seal.json", dict(config=config, files=paths, release=False)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("pin")
    parser.add_argument("out", type=Path)
    parser.add_argument("--survey", type=Path)
    args = parser.parse_args()
    run(args.folder, args.pin, args.out, args.survey)
