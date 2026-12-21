"""M08 · python -m scripts.shopmap_object_stability ../ShopMap OUT.json"""

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import sys


SCENE = "Site03/Crop/VGGT-Height/scene.json"


def audit(root, *, enabled=False):
    if enabled is False:
        return None
    if enabled is not True:
        raise ValueError("enabled phải là bool")

    from packages.shopmap import object_stability
    from scripts import shopmap_floor_audit as adapter

    rec, info, views, raw = adapter.load_site(root)
    payload = (Path(root) / SCENE).read_bytes()
    adapter.require(sha256(payload).hexdigest() == adapter.PINS[SCENE], "Sai bản xuất Crop")
    exported = json.loads(payload)
    camera_ids = [v["id"] for v in views]
    adapter.require(exported["version"] == 1 and exported["asset_type"] == "reconstructed"
                    and exported["scale_verified"] is False
                    and [c["id"] for c in exported["cameras"]] == camera_ids,
                    "Sai phiên bản, nguồn hoặc thứ tự góc")

    scene, grid, cloud = rec.reconstruct(raw, views, info["heightMedian"])
    keys = ("version", "coordinate_system", "width", "depth", "assumed_camera_height_m")
    adapter.require(all(scene[k] == exported[k] for k in keys)
                    and [c["id"] for c in scene["cameras"]] == camera_ids
                    and grid["step_m"] == scene["quality"]["grid_m"] == exported["quality"]["grid_m"]
                    and len(cloud[0]) == exported["quality"]["point_count"],
                    "Khung sàn hoặc tập điểm khác bản xuất")
    adapter.require(scene["objects"] == exported["objects"], "Đối tượng khác bản xuất đủ góc")
    results = object_stability.evaluate(scene, cloud, rec.extract_objects, enabled=True)
    return dict(
        experiment="M08", site="Site03", variant="Crop/VGGT-Height",
        source="real", provenance="reconstructed", status="MAP_ONLY",
        physicalAccuracy=None, physicalSyncVerified=False, scaleVerified=False,
        inputs=adapter.PINS, revision=info["revision"], manifest=info["manifest"],
        sceneCalibration=info["sceneCalibration"], frameId="shopmap:" + adapter.PINS[SCENE],
        driver=adapter.sha(__file__), module=adapter.sha(object_stability.__file__),
        adapter=adapter.sha(adapter.__file__), seed=7,
        protocol=dict(
            baselineObjectsVerified=True, jointVGGTPredictions=True, fixedFloor=True,
            sceneChanged=False, omittedSource="points_only", coordinateSystem=scene["coordinate_system"],
            widthM=scene["width"], depthM=scene["depth"], gridM=grid["step_m"],
            pointCount=len(cloud[0]), imageCount=sum(len(v["files"]) for v in views),
            matching="same_kind_max_cardinality_then_max_sum_iou", minIoU=0.5,
            shelfKinds=sorted(object_stability.SHELVES), footprintIoU="union_of_rectangles_xy",
            pairMetrics="matched_only", strata="original_objects_only", lengthUnit="nominal_m",
        ),
        results=results,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shopmap", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    if args.out.resolve().is_relative_to(args.shopmap.resolve()):
        parser.error("Chọn tệp kết quả ngoài thư mục ShopMap nguồn")
    if args.out.exists():
        raise FileExistsError("Tệp kết quả đã tồn tại")
    report = audit(args.shopmap, enabled=True)
    payload = json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2)
    with args.out.open("x", encoding="utf-8") as output:
        output.write(payload)
    print("MAP_ONLY · Cùng sàn và dự đoán đa góc. Chưa kiểm định thực địa.")
    print("Bỏ góc | Nhóm | Giữ | Mất | Thêm | IoU vùng sàn | IoU cặp TB | Lệch tâm TB (m danh định)")
    for fold in report["results"]["leaveOneOut"]:
        for group, name in (("all", "Tất cả"), ("shelves", "Kệ")):
            row = fold[group]
            print(fold["omittedCamera"], name, row["kept"], row["lost"], row["added"],
                  row["footprintIoU"], row["meanIoU"], row["meanCenterShiftM"], sep=" | ")


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    for key in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "BLIS_NUM_THREADS"):
        os.environ[key] = "1"
    main()
