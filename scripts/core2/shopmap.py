"""M02 · Dựng lại từ cache đã khóa, đi qua adapter Node, xuất bản đồ chứng cứ và điểm 3D."""
import argparse
from dataclasses import dataclass
from pathlib import Path
import json
import subprocess
from time import perf_counter

import numpy as np
from scipy.spatial.distance import pdist

from scripts.core2 import runtime
from scripts import shopmap_floor_audit as audit
from packages.shopmap import support_grid, survey_check
from packages.core2 import reconstruction as rec


POINTS = "180b3c4846c76ec873d37b8047e2dcc357b46a4c866019d4c95a556107646374"
SCENE = "Site03/Crop/VGGT-Height/scene.json"
SUPPORT = "Site03/Crop/VGGT-Height/support.npz"


@dataclass
class PinnedVGGT:
    """Hồ sơ Site03 riêng, chỉ lấy các nguồn và thuật toán đã được kiểm tra."""
    root: Path

    def reconstruct(self):
        p = self.root / SCENE
        module, info, views, raw = audit.load_site(self.root)
        scene, grid, points = module.reconstruct(raw, views, cam_height=info["heightMedian"])
        original = runtime.verify(p, audit.PINS[SCENE])
        # Phần xuất bổ sung mô tả nguồn và cảnh báo. Giữ các giá trị của tệp đã ghim.
        for k in ("version", "width", "depth", "cameras", "objects", "walls", "coordinate_system",
                  "quality", "scale_verified", "assumed_camera_height_m"):
            if scene[k] != original[k]:
                raise ValueError("Khác bản dựng tại " + k)
        with np.load(self.root/SUPPORT, allow_pickle=False) as archive:
            if not all(np.array_equal(grid[k], archive[k]) for k in archive.files):
                raise ValueError("Sai số hỗ trợ")
        cloud = p.with_name("points.npz")
        if runtime.pin(cloud) != POINTS:
            raise ValueError("Sai điểm bản đóng gói")
        with np.load(cloud, allow_pickle=False) as archive:
            for arr, key in zip(points, ("xyz", "ade20k", "camera_index"), strict=True):
                if not np.array_equal(arr[::5], archive[key]):
                    raise ValueError("Sai bằng chứng 3D " + key)
        self.info = info
        return rec.Reconstruction(original, rec.Cloud(*points), grid, "VGGT-cache+SegFormer",
                                  audit.PINS[SCENE], audit.PINS[SUPPORT]).check()


def import_scene(path, store, *, synthetic=False):
    flags = ["--synthetic"] if synthetic else []
    data = subprocess.check_output(["node", str(runtime.ROOT/"scripts/shopmap.mjs"), *flags, store, str(path)])
    scene = json.loads(data)["map"]
    if scene["map_version"] != runtime.pin(path) or scene["store_id"] != store:
        raise ValueError("Sai mã bản đồ")
    return scene


def evaluate(backend: rec.Backend, grid, scene):
    rebuilt = backend.reconstruct()
    scope = survey_check.scope_of(scene)
    if (rebuilt.map_version != scope["map_version"] or scope["frame_id"] != "shopmap:" + rebuilt.map_version
            or scene["provenance"] != grid.provenance or scope["measurement_unit"] != "m"
            or [c["camera_id"] for c in scene["cameras"]] != [c["id"] for c in rebuilt.scene["cameras"]]):
        raise ValueError("Bản dựng không cùng adapter")
    data = rec.coverage(rebuilt, grid)
    if abs(sum(data.counts[k]["area"] for k in ("unknown", "inferred", "observed", "low_confidence"))
           - grid.width*grid.depth) > 1e-8:
        raise ValueError("Tổng diện tích sai")
    return rebuilt, data, scope


def run(root, out, store):
    config = dict(source=audit.PINS, points=POINTS, driver=runtime.pin(Path(__file__)),
                  modules={m.__name__: runtime.pin(Path(m.__file__)) for m in
                           (rec, support_grid, survey_check, audit, runtime)},
                  adapter={f: runtime.pin(runtime.ROOT/f) for f in
                           ("scripts/shopmap.mjs", "packages/shopmap/index.mjs", "packages/shopmap/geometry.mjs")})
    out.mkdir(exist_ok=False, parents=True)
    start = perf_counter()
    scene = import_scene(root/SCENE, store)
    missing = survey_check.check(scene, enabled=True)
    if missing["status"] != "MISSING_REFERENCE" or scene["validation_status"] != "MAP_ONLY":
        raise ValueError("Phải giữ bản đồ ở chế độ xem xét")
    grid = support_grid.load_support_grid(root/SCENE, root/SUPPORT, map_sha256=audit.PINS[SCENE],
                                         support_sha256=audit.PINS[SUPPORT], enabled=True)
    backend = PinnedVGGT(root)
    rebuilt, data, scope = evaluate(backend, grid, scene)
    centers = [cam["camera_xyz"] for cam in rebuilt.scene["cameras"]]
    ref = [v["xyz"] for v in backend.info["views"]]
    err = pdist(centers) - pdist(ref)
    report = dict(scope=scope, source="real", asset="reconstructed", engine=rebuilt.engine,
                  size=[grid.width, grid.depth], cameras=len(centers), pairDistanceRMSE=float(np.mean(err**2)**.5),
                  images=sum(len(c["files"]) for c in rebuilt.scene["cameras"]),
                  points=len(rebuilt.cloud.xyz), initial=grid.summary(), evidence=data.counts,
                  wallCandidates=rebuilt.scene["walls"], shelfCandidates=scene["shelves"],
                  floorInliers=rebuilt.scene["quality"]["floor_inlier_fraction"],
                  plane=dict(normal=[0, 0, 1], offset=0, frame=scope["frame_id"], source="reconstructed"),
                  field=missing, release=False, validation="MAP_ONLY")
    # Hình khối minh họa nằm ngoài sản phẩm này. Chỉ xuất điểm có dữ liệu độ sâu, không thêm tường.
    arrays = dict(xyz=rebuilt.cloud.xyz, source_index=rebuilt.cloud.camera_index, semantic=rebuilt.cloud.semantic,
                  states=grid.states, status=data.status, area=grid.cell_area_m2, floor_views=data.floor_views,
                  obstacle_views=data.obstacle_views, walkable_candidate=data.walkable_candidate,
                  blocks=grid.block_mask, step=np.array(grid.step_m))
    with (out/"geometry.npz").open("xb") as f:
        np.savez_compressed(f, **arrays)
    files = {"geometry.npz": runtime.pin(out/"geometry.npz"), "map.json": runtime.write(out/"map.json", scene),
             "report.json": runtime.write(out/"report.json", report)}
    duration = perf_counter()-start
    runtime.write(out/"timing.json", dict(seconds=duration, includesModelInference=False))
    print(scope["store_id"], report["images"], report["points"], report["pairDistanceRMSE"],
          {k: data.counts[k] for k in ("unknown", "observed", "inferred", "low_confidence")})
    print(runtime.write(out/"seal.json", dict(config=config, files=files, scope=scope, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("shopmap", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--store", required=True)
    args = p.parse_args()
    run(args.shopmap, args.out, args.store)
