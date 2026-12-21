"""M06 · Kiểm tra tỷ lệ của Site03 Crop trên các dự đoán VGGT đã khóa."""

import argparse
import json
import os
from pathlib import Path
import sys


def audit(root):
    import numpy as np

    from packages.shopmap import camera_scale, floor_fit
    from scripts import shopmap_floor_audit as adapter

    rec, info, views, raw = adapter.load_site(root)
    reference = np.asarray([camera["xyz"] for camera in info["views"]], dtype=float)
    n = len(views)
    adapter.require(reference.shape == (n, 3) and len({v["id"] for v in views}) == n
                    and raw["K"].shape == (n, 3, 3) and raw["E"].shape == (n, 3, 4)
                    and raw["z"].shape[0] == n, "Số góc hoặc ma trận camera không khớp")
    adapter.require(info["heightMedian"] == np.median(reference[:, 2]),
                    "Trung vị chiều cao khác đối chứng")
    points, labels, sources, centers = rec.unproject(
        raw["z"], raw["K"], raw["E"], raw["labels"], raw["confidence"])
    floor = np.isin(labels, rec.FLOOR)
    results = camera_scale.evaluate(points[floor], sources[floor], centers, reference, rec.plane)
    scene = json.loads((Path(root) / "Site03/Crop/VGGT-Height/scene.json").read_bytes())
    return dict(
        experiment="M06", site="Site03", variant="Crop/VGGT-Height",
        source="real", provenance="reconstructed", status="MAP_ONLY",
        physicalAccuracy=None, physicalSyncVerified=False, scaleVerified=False,
        inputs=adapter.PINS, revision=info["revision"], manifest=info["manifest"],
        sceneCalibration=info["sceneCalibration"],
        driver=adapter.sha(__file__), module=adapter.sha(camera_scale.__file__),
        adapter=adapter.sha(adapter.__file__), floorFit=adapter.sha(floor_fit.__file__), seed=7,
        protocol=dict(
            jointVGGTPredictions=True, scaleUnit="nominal_m_per_VGGT_unit",
            heightReference="calibration_z_above_z0", residual="prediction_minus_calibration",
            cameraIndex="zero_based_input_order", pairErrorsOrder="trainCameras",
            uniquePairs=n * (n - 1) // 2, testsPerPair=2, floorPoints=int(floor.sum()),
            sceneChanged=False, baselineConnected=scene["quality"]["connected"],
            connectivityRecomputed=False, reprojectionInvariantUnderUniformScale=True,
        ),
        results=results,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shopmap", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    report = audit(args.shopmap)
    payload = json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2)
    with args.out.open("x", encoding="utf-8") as output:
        output.write(payload)
    print("MAP_ONLY · Mét danh định theo hiệu chuẩn, VGGT dự đoán chung các góc. "
          "Chưa kiểm định thực địa.")
    if report["results"]["invalidHeights"]:
        print("Cảnh báo · Tâm không cao hơn sàn ước lượng, vẫn tính vào RMSE.",
              report["results"]["invalidHeights"])
    print("Nhánh | Hệ số đủ góc | RMSE cặp tâm giữ lại (m) | RMSE chiều cao giữ lại (m)")
    for name, row in report["results"]["held"].items():
        print(name, report["results"]["full"][name]["scale"],
              row["pairs"]["rmseM"], row["heights"]["rmseM"], sep=" | ")


if __name__ == "__main__":
    # Giới hạn luồng trước khi bộ nạp nhập NumPy và SciPy.
    sys.dont_write_bytecode = True
    for key in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "BLIS_NUM_THREADS"):
        os.environ[key] = "1"
    main()
