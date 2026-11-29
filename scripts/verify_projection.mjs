import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  intersectRayWithGround,
  isPointInAabb,
  rotateVectorByQuaternion,
  worldToGrid
} from "../packages/spatial_mapping/index.mjs";

export function verifyProjection(manifestPath = "datasets/manifests/perceive-site03-scenario007.json") {
  const workspace = process.cwd();
  const datasetManifest = JSON.parse(fs.readFileSync(path.resolve(workspace, manifestPath), "utf8"));
  const datasetRoot = path.resolve(workspace, datasetManifest.root);
  const scene = JSON.parse(
    fs.readFileSync(path.resolve(datasetRoot, datasetManifest.scene_calibration_file), "utf8")
  );
  const aabb = datasetManifest.layout.floor_extent_m;
  const gridOrigin = datasetManifest.coordinates.grid_top_left_m;
  const cellSize = datasetManifest.coordinates.grid_cell_m;

  const cameras = scene["bcam-keys"].map((cameraId, index) => {
    const transform = scene["bcam-transforms"][index];
    // Working convention inferred from the pose data: camera-local +Z maps toward the floor.
    const opticalAxisWorld = rotateVectorByQuaternion(transform.rotation, [0, 0, 1]);
    const groundPoint = intersectRayWithGround(transform.translation, opticalAxisWorld, 0);
    return {
      camera_id: cameraId,
      camera_position_m: transform.translation,
      optical_axis_world: opticalAxisWorld,
      principal_ray_ground_point_m: groundPoint,
      grid_coordinate: worldToGrid(groundPoint, gridOrigin, cellSize),
      inside_floor_extent: isPointInAabb(groundPoint, aabb)
    };
  });

  return {
    method: "publisher-defined central optical ray (+Z sensor axis) intersected with world z=0",
    limitation: "P0-08 confirms +Z and active xyzw from publisher source; this legacy floor intersection remains a coherence check, not a reprojection-error benchmark.",
    all_inside_floor_extent: cameras.every((camera) => camera.inside_floor_extent),
    cameras
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  console.log(JSON.stringify(verifyProjection(process.argv[2]), null, 2));
}
