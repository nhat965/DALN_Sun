"""M12 · python -m scripts.shopmap_grid_orientation ../ShopMap OUT.json"""
import argparse
import json
from pathlib import Path

from packages.shopmap import grid_orientation as model
from scripts import shopmap_floor_audit as adapter
from scripts.shopmap_object_stability import SCENE


def verified(root):
    rec, info, views, raw = adapter.load_site(root)
    exported = json.loads((root/SCENE).read_bytes())
    scene, grid, cloud = rec.reconstruct(raw,views,info["heightMedian"])
    keys = ("version","coordinate_system","width","depth","objects","assumed_camera_height_m")
    adapter.require(exported["asset_type"] == "reconstructed" and exported["scale_verified"] is False
                    and all(exported[k] == scene[k] for k in keys)
                    and [v["id"] for v in views] == [c["id"] for c in exported["cameras"]]
                    and grid["step_m"] == exported["quality"]["grid_m"] == scene["quality"]["grid_m"]
                    and len(cloud[0]) == exported["quality"]["point_count"],"Sai bản dựng")
    return rec, info, scene, cloud


def metadata(info, scene):
    return dict(site="Site03", source="real", provenance="reconstructed", status="MAP_ONLY",
                physicalAccuracy=None, physicalSyncVerified=False, scaleVerified=False, release=False,
                inputs=adapter.PINS, revision=info["revision"], manifest=info["manifest"],
                sceneCalibration=info["sceneCalibration"], frameId="shopmap:"+adapter.PINS[SCENE],
                adapter=adapter.sha(adapter.__file__), driver=adapter.sha(__file__),
                model=adapter.sha(model.__file__), metric=adapter.sha(model.metric.__file__),
                grid=scene["quality"]["grid_m"], lengthUnit="nominal_m", minIoU=.5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shopmap",type=Path)
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    if args.out.exists() or args.out.resolve().is_relative_to(args.shopmap.resolve()):
        parser.error("Cần đường dẫn mới ngoài ShopMap")
    rec, info, scene, cloud = verified(args.shopmap)
    result = model.audit(scene,cloud,rec.extract_objects,enabled=True)
    report = dict(metadata(info,scene),experiment="M12",results=result)
    with args.out.open("x",encoding="utf-8") as out:
        json.dump(report,out,indent=2,ensure_ascii=False,allow_nan=False)
    print("MAP_ONLY",result["sizes"],result["shelfSizes"])
    for row in result["pairs"]:
        print(row["first"],row["second"],row["all"]["kept"],row["shelves"]["kept"],
              row["shelves"]["footprintIoU"])


if __name__ == "__main__":
    main()
