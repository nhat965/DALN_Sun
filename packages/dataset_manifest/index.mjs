import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";

export const UNIFIED_SCHEMA_VERSION = "1.0.0";
export const LEGACY_SCHEMA_VERSION = "0.1.0";

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
export const schemaPath = path.resolve(
  moduleDirectory,
  "../../schemas/dataset-manifest-1.0.0.schema.json"
);
export const datasetManifestSchema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: true });
const validateUnified = ajv.compile(datasetManifestSchema);

function legacyProvenance(value) {
  if (value === "real_privacy_processed" || value === "real") return "real";
  if (["reconstructed", "synthetic", "mixed", "unknown"].includes(value)) return value;
  return "unknown";
}

function legacyAsset({ assetId, relativePath, assetType, format, provenance, sha256 }) {
  return {
    asset_id: assetId,
    relative_path: relativePath,
    asset_type: assetType,
    file_format: format,
    ...(sha256 ? { sha256 } : {}),
    provenance,
    availability_status: "unknown"
  };
}

/**
 * Deterministically projects the tracked 0.1.0 Perceive manifest into the
 * unified structural model. The original document is retained verbatim in
 * extensions so dataset-specific metadata is not lost or silently redefined.
 */
export function migrateLegacyManifest(legacy) {
  if (legacy?.$schema_version !== LEGACY_SCHEMA_VERSION) {
    throw new Error(`Expected legacy schema ${LEGACY_SCHEMA_VERSION}.`);
  }

  const provenance = legacyProvenance(legacy.provenance);
  const cameras = Array.isArray(legacy.cameras) ? legacy.cameras : [];
  const assets = [
    legacyAsset({
      assetId: "source-manifest",
      relativePath: legacy.manifest_file,
      assetType: "source_manifest",
      format: "json",
      provenance
    }),
    legacyAsset({
      assetId: "ground-truth",
      relativePath: legacy.annotation_file,
      assetType: "annotation",
      format: "json",
      provenance
    }),
    legacyAsset({
      assetId: "scene-calibration",
      relativePath: legacy.scene_calibration_file,
      assetType: "calibration",
      format: "json",
      provenance
    })
  ];

  for (const camera of cameras) {
    assets.push(
      legacyAsset({
        assetId: `video:${camera.id}`,
        relativePath: camera.video,
        assetType: "video",
        format: "mp4",
        provenance,
        sha256: camera.sha256
      }),
      legacyAsset({
        assetId: `calibration:${camera.id}`,
        relativePath: camera.calibration,
        assetType: "calibration",
        format: "json",
        provenance
      })
    );
  }

  const unifiedCameras = cameras.map((camera) => {
    const sensor0 = `${camera.id}:sensor0`;
    const sensor1 = `${camera.id}:sensor1`;
    return {
      camera_id: camera.id,
      camera_type: "stereo",
      sensors: [
        { sensor_id: sensor0, sensor_type: "image", calibration_ref: `calibration:${camera.id}` },
        { sensor_id: sensor1, sensor_type: "image", calibration_ref: `calibration:${camera.id}` }
      ],
      stereo: {
        sensor_refs: [sensor0, sensor1],
        verification_status: "verified"
      }
    };
  });

  const videoStreams = cameras.map((camera) => ({
    stream_id: `stream:${camera.id}`,
    camera_ref: camera.id,
    sensor_refs: [`${camera.id}:sensor0`, `${camera.id}:sensor1`],
    asset_ref: `video:${camera.id}`,
    frame_rate: legacy.timebase.fps,
    frame_count: legacy.timebase.expected_frames,
    timestamp_reference: legacy.timebase.epoch,
    synchronization: {
      group_id: legacy.session_id,
      method: "declared",
      verification_status: "verified"
    },
    metadata_status: "verified"
  }));

  const calibrations = cameras.map((camera) => ({
    calibration_id: `calibration:${camera.id}`,
    camera_ref: camera.id,
    sensor_refs: [`${camera.id}:sensor0`, `${camera.id}:sensor1`],
    revision: "unknown",
    asset_ref: `calibration:${camera.id}`,
    camera_model: "unknown",
    distortion_model: "unknown",
    coordinate_system_ref: "world",
    verification_status: "partially_verified"
  }));

  const coordinateSystem = {
    coordinate_system_id: "world",
    units: legacy.coordinates?.world_unit === "metre" ? "metre" : "unknown",
    origin: {
      description: "Legacy manifest does not define a complete world-origin convention."
    },
    axes: { x: "unknown", y: "unknown", z: "unknown" },
    handedness: "unknown",
    floor_plane: { description: legacy.coordinates?.ground_plane ?? "unknown" },
    verification_status: "partially_verified"
  };
  if (Array.isArray(legacy.layout?.floor_extent_m) && legacy.layout.floor_extent_m.length === 4) {
    coordinateSystem.floor_extent = {
      minimum: legacy.layout.floor_extent_m.slice(0, 2),
      maximum: legacy.layout.floor_extent_m.slice(2, 4)
    };
  }
  if (legacy.coordinates?.grid_cell_m && legacy.coordinates?.grid_top_left_m && legacy.coordinates?.grid_size) {
    coordinateSystem.grid = {
      resolution: legacy.coordinates.grid_cell_m,
      origin: legacy.coordinates.grid_top_left_m,
      size: legacy.coordinates.grid_size
    };
  }

  return {
    $schema: "../../schemas/dataset-manifest-1.0.0.schema.json",
    schema_version: UNIFIED_SCHEMA_VERSION,
    dataset: {
      dataset_id: legacy.dataset_id,
      revision: legacy.dataset_revision,
      name: legacy.dataset_id,
      description: Array.isArray(legacy.notes) ? legacy.notes.join(" ") : "",
      source: { name: legacy.dataset_id, revision: legacy.dataset_revision },
      provenance,
      license: {
        identifier: legacy.license,
        verification_status: "unknown",
        use_scope: legacy.use_scope
      },
      data_classification: "unknown"
    },
    site: {
      site_id: legacy.site_id,
      scenario_id: legacy.session_id,
      scene_id: legacy.scene_id,
      scene_revision: "unknown",
      recording_session_id: legacy.session_id,
      recording_time: {
        value: legacy.timebase.epoch,
        verification_status: "verified"
      }
    },
    dataset_root: legacy.root,
    assets,
    cameras: unifiedCameras,
    video_streams: videoStreams,
    calibrations,
    coordinate_systems: [coordinateSystem],
    ground_truth: [
      {
        ground_truth_id: "ground-truth:floor-trajectories",
        annotation_type: "floor_trajectories",
        asset_ref: "ground-truth",
        annotation_format: "perceive-json",
        coordinate_system_ref: "world",
        frame_reference: legacy.timebase.master,
        provenance,
        verification_status: "verified"
      }
    ],
    extensions: {
      compatibility_adapter: `legacy-${LEGACY_SCHEMA_VERSION}`,
      legacy_manifest: structuredClone(legacy)
    }
  };
}

export function normalizeManifest(document) {
  if (document?.schema_version === UNIFIED_SCHEMA_VERSION) {
    return { document, compatibility: "native" };
  }
  if (document?.$schema_version === LEGACY_SCHEMA_VERSION) {
    return { document: migrateLegacyManifest(document), compatibility: `legacy-${LEGACY_SCHEMA_VERSION}` };
  }
  return { document, compatibility: "unsupported" };
}

export function validateManifestStructure(document) {
  const normalized = normalizeManifest(document);
  const valid = validateUnified(normalized.document);
  return {
    ok: Boolean(valid),
    layer: "structural",
    schema_version: UNIFIED_SCHEMA_VERSION,
    compatibility: normalized.compatibility,
    normalized: normalized.document,
    errors: valid
      ? []
      : (validateUnified.errors ?? []).map((error) => ({
          instance_path: error.instancePath,
          schema_path: error.schemaPath,
          keyword: error.keyword,
          message: error.message,
          params: error.params
        }))
  };
}

export function validateManifestFile(manifestPath) {
  const absolutePath = path.resolve(manifestPath);
  const document = JSON.parse(fs.readFileSync(absolutePath, "utf8"));
  const result = validateManifestStructure(document);
  return { ...result, manifest_path: absolutePath };
}
