import crypto from "node:crypto";
import fs from "node:fs";

import { assertValidContract, validateGroundTruthRecord } from "../contracts/index.mjs";
import { sha256FileStreaming } from "../dataset_validation/physical.mjs";
import { prepareAuthorizedDatasetRoot, resolveSecureAssetPath } from "../dataset_validation/secure_path.mjs";

export const PUBLISHER_SOURCE_REVISION = "7e334db96ca7ab685628365a2eaa2d5e8117eac3";
const MAX_ANNOTATION_BYTES = 10 * 1024 * 1024;
const MAX_SOURCE_ANNOTATIONS = 1_000_000;

export class GroundTruthError extends Error {
  constructor(code, message, details = null) { super(message); this.name = "GroundTruthError"; this.code = code; this.details = details; }
}

export function gridToWorld(gridX, gridY, { topLeft, cellSize }) {
  if (![gridX, gridY, ...topLeft, cellSize].every(Number.isFinite) || cellSize <= 0) throw new GroundTruthError("COORDINATE_TRANSFORM_INVALID", "Grid transform values must be finite and cell size positive.");
  const stable = (value) => Number(value.toFixed(12));
  return [stable(topLeft[0] + gridX * cellSize), stable(topLeft[1] + gridY * cellSize), 0];
}

export function authorizeGroundTruth({ manifestPath, authorizedRoot, repoRoot = process.cwd(), hashFile = sha256FileStreaming }) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const root = prepareAuthorizedDatasetRoot({ workspaceRoot: repoRoot, authorizedRoot, manifestDatasetRoot: manifest.root ?? "." });
  const resolved = resolveSecureAssetPath({ canonicalRoot: root.canonicalRoot, relativePath: manifest.annotation_file });
  if (!resolved.exists || !resolved.canonicalPath) throw new GroundTruthError("ANNOTATION_MISSING", "Publisher annotation file is missing.");
  const stat = fs.statSync(resolved.canonicalPath);
  if (!stat.isFile()) throw new GroundTruthError("ANNOTATION_NOT_REGULAR", "Publisher annotation must be a regular file.");
  if (stat.size > MAX_ANNOTATION_BYTES) throw new GroundTruthError("ANNOTATION_TOO_LARGE", `Publisher annotation exceeds ${MAX_ANNOTATION_BYTES} bytes.`);
  let annotation;
  try { annotation = JSON.parse(fs.readFileSync(resolved.canonicalPath, "utf8")); }
  catch (error) { throw new GroundTruthError("ANNOTATION_JSON_INVALID", "Publisher annotation is not valid JSON.", error.message); }
  return { manifest, annotation, canonicalPath: resolved.canonicalPath, relativePath: manifest.annotation_file.replaceAll("\\", "/"), sizeBytes: stat.size, sha256: hashFile(resolved.canonicalPath) };
}

function rejection(trackIndex, pointIndex, code, message, sourceTuple = null) {
  return { track_index: trackIndex, point_index: pointIndex, code, message, source_tuple: sourceTuple };
}

function metadataErrors(manifest, data) {
  const meta = data?.track_results;
  if (!meta || typeof meta !== "object") return ["track_results is required"];
  const expected = manifest.coordinates;
  const errors = [];
  if (meta.width !== expected.grid_size[0] || meta.height !== expected.grid_size[1]) errors.push("publisher grid dimensions differ from manifest");
  if (meta["hist-sz"] !== expected.grid_cell_m) errors.push("publisher histogram cell size differs from manifest");
  if (JSON.stringify(meta["top-left"]) !== JSON.stringify(expected.grid_top_left_m)) errors.push("publisher grid origin differs from manifest");
  if (meta.frames !== manifest.timebase.expected_frames || meta["start-frame"] !== 0) errors.push("publisher frame scope differs from manifest");
  if (!Number.isFinite(meta["frame-duration"]) || meta["frame-duration"] <= 0) errors.push("publisher frame-duration is invalid");
  return errors;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
}

export function normalizePublisherGroundTruth({ manifest, annotation, relativePath, sha256, publisherSourceRevision = PUBLISHER_SOURCE_REVISION }) {
  const errors = metadataErrors(manifest, annotation);
  if (errors.length) throw new GroundTruthError("ANNOTATION_METADATA_MISMATCH", "Publisher metadata is incompatible with the approved manifest.", errors);
  const meta = annotation.track_results;
  if (!Array.isArray(meta.tracks)) throw new GroundTruthError("TRACKS_INVALID", "track_results.tracks must be an array.");
  const records = [];
  const rejections = [];
  const seen = new Set();
  let sourceCount = 0;
  for (const [trackIndex, track] of meta.tracks.entries()) {
    if (!Array.isArray(track?.path)) { rejections.push(rejection(trackIndex, null, "TRACK_PATH_INVALID", "track path must be an array")); continue; }
    for (const [pointIndex, point] of track.path.entries()) {
      sourceCount += 1;
      if (sourceCount > MAX_SOURCE_ANNOTATIONS) throw new GroundTruthError("ANNOTATION_RECORD_LIMIT", `Annotation exceeds ${MAX_SOURCE_ANNOTATIONS} points.`);
      if (!Number.isInteger(track.id) || track.id < 0) { rejections.push(rejection(trackIndex, pointIndex, "TRACK_ID_INVALID", "publisher track id must be a non-negative integer", point)); continue; }
      if (!Array.isArray(point) || point.length < 4 || point.length > 6) { rejections.push(rejection(trackIndex, pointIndex, "POINT_SHAPE_INVALID", "publisher point must contain 4 to 6 fields", point)); continue; }
      const [gridX, gridY, frameIndex, gaze, p3dIndex] = point;
      if (![gridX, gridY, frameIndex, gaze].every(Number.isFinite) || (p3dIndex !== undefined && !Number.isInteger(p3dIndex))) { rejections.push(rejection(trackIndex, pointIndex, "POINT_VALUE_INVALID", "point fields must be finite and p3d index integral", point)); continue; }
      if (!Number.isInteger(gridX) || !Number.isInteger(gridY) || gridX < 0 || gridY < 0 || gridX >= meta.width || gridY >= meta.height) { rejections.push(rejection(trackIndex, pointIndex, "GRID_COORDINATE_OUT_OF_RANGE", "grid indices are outside publisher dimensions", point)); continue; }
      if (!Number.isInteger(frameIndex) || frameIndex < meta["start-frame"] || frameIndex >= meta["start-frame"] + meta.frames) { rejections.push(rejection(trackIndex, pointIndex, "FRAME_INDEX_INVALID", "frame index is outside publisher frame scope", point)); continue; }
      const identity = `${track.id}:${frameIndex}`;
      if (seen.has(identity)) { rejections.push(rejection(trackIndex, pointIndex, "DUPLICATE_TRACK_FRAME", "duplicate publisher track/frame annotation", point)); continue; }
      seen.add(identity);
      const world = gridToWorld(gridX, gridY, { topLeft: meta["top-left"], cellSize: meta["hist-sz"] });
      const record = {
        schema_version: "1.0.0", record_type: "GROUND_TRUTH_TRAJECTORY_POINT",
        record_id: `gt:${manifest.dataset_id}:${manifest.session_id}:track:${track.id}:frame:${frameIndex}`,
        data_mode: "GROUND_TRUTH",
        dataset_scope: { dataset_id: manifest.dataset_id, dataset_revision: manifest.dataset_revision, site_id: manifest.site_id, scene_id: manifest.scene_id, session_id: manifest.session_id },
        source_annotation: { relative_path: relativePath, sha256, publisher_repository: "https://github.com/prcvlabs/multiview", publisher_source_revision: publisherSourceRevision, publisher_track_id: track.id, source_point_index: pointIndex, source_tuple: point },
        frame: { source_frame_index: frameIndex, frame_index_scope: "DATASET_SESSION_ZERO_BASED", timestamp: { status: "AVAILABLE", source: "PUBLISHER_FRAME_DURATION_DERIVED", seconds: (frameIndex - meta["start-frame"]) * meta["frame-duration"] }, synchronization_status: "UNVERIFIED" },
        source_position: { grid_xy: [gridX, gridY], coordinate_space: "PUBLISHER_HISTOGRAM_GRID_INDEX", grid_origin_world_metres: meta["top-left"], cell_size_metres: meta["hist-sz"], indexing_convention: "ZERO_BASED_NO_CELL_CENTER_OFFSET" },
        normalized_position: { values: world, coordinate_space: "PUBLISHER_LOCALIZATION_PLANE_METRES", unit: "metre", plane: "z=0", transformation: "world_xy=grid_xy*hist_sz+top_left" },
        publisher_attributes: { label: String(track.label ?? ""), gaze_direction_radians: gaze, ...(p3dIndex === undefined ? {} : { p3d_index: p3dIndex }) },
        validity_status: "VALID",
        limitations: ["ANONYMOUS_PUBLISHER_FLOOR_TRACK", "NOT_IMAGE_SPACE_BOUNDING_BOX_GROUND_TRUTH", "NOT_INDEPENDENTLY_SURVEYED_PHYSICAL_FOOTPOINT", "PHYSICAL_SYNCHRONIZATION_UNVERIFIED"],
      };
      const validation = validateGroundTruthRecord(record);
      if (!validation.ok) { rejections.push(rejection(trackIndex, pointIndex, "NORMALIZED_CONTRACT_INVALID", "normalized record failed schema validation", point)); continue; }
      records.push(record);
    }
  }
  records.sort((left, right) => left.frame.source_frame_index - right.frame.source_frame_index || left.source_annotation.publisher_track_id - right.source_annotation.publisher_track_id);
  const jsonl = records.map((item) => JSON.stringify(canonical(item))).join("\n") + (records.length ? "\n" : "");
  const frames = [...new Set(records.map((item) => item.frame.source_frame_index))].sort((a, b) => a - b);
  const tracks = [...new Set(records.map((item) => item.source_annotation.publisher_track_id))].sort((a, b) => a - b);
  const xs = records.map((item) => item.normalized_position.values[0]);
  const ys = records.map((item) => item.normalized_position.values[1]);
  return {
    records, rejections,
    integrity: { record_count: records.length, size_bytes: Buffer.byteLength(jsonl), sha256: crypto.createHash("sha256").update(jsonl).digest("hex") },
    summary: { source_annotations: sourceCount, normalized_annotations: records.length, rejected_annotations: rejections.length, publisher_tracks: tracks.length, publisher_track_ids: tracks, distinct_annotated_frames: frames.length, frame_coverage: frames.length ? [frames[0], frames.at(-1)] : null, missing_annotated_frame_indices: Array.from({ length: meta.frames }, (_, index) => meta["start-frame"] + index).filter((item) => !frames.includes(item)), world_bounds_metres: records.length ? { x: [Math.min(...xs), Math.max(...xs)], y: [Math.min(...ys), Math.max(...ys)] } : null },
    capability_matrix: [
      { metric_family: "Image-space detection", available_evidence: "none", missing_evidence: "per-camera bounding boxes/classes", readiness: "NOT_READY" },
      { metric_family: "Local image-space tracking", available_evidence: "none", missing_evidence: "per-camera track observations", readiness: "NOT_READY" },
      { metric_family: "Global association", available_evidence: "anonymous publisher floor-track IDs", missing_evidence: "compatible predictions and association protocol", readiness: "CONTRACT_READY_NOT_EVALUATED" },
      { metric_family: "World-space trajectory", available_evidence: "publisher grid tracks normalized to publisher plane metres", missing_evidence: "compatible predictions", readiness: "CONTRACT_READY_NOT_EVALUATED" },
      { metric_family: "Physical localization", available_evidence: "publisher computational grid only", missing_evidence: "independently surveyed correspondences", readiness: "NOT_EVALUATED" },
    ],
  };
}

export function loadAndNormalizeGroundTruth(options) {
  const source = authorizeGroundTruth(options);
  const before = source.sha256;
  const result = normalizePublisherGroundTruth(source);
  const after = sha256FileStreaming(source.canonicalPath);
  if (before !== after) throw new GroundTruthError("RAW_ANNOTATION_MUTATED", "Publisher annotation changed during normalization.");
  return { ...result, source: { relative_path: source.relativePath, size_bytes: source.sizeBytes, sha256: source.sha256, publisher_source_revision: PUBLISHER_SOURCE_REVISION, raw_mutation_status: "UNCHANGED" } };
}

export function assertGroundTruthRecord(record) { return assertValidContract("ground_truth", record); }

export function associateGroundTruthForEvaluation(frameGroup, records) {
  if (frameGroup?.alignment_method !== "SOURCE_FRAME_INDEX_METADATA_ALIGNMENT") throw new GroundTruthError("FRAME_GROUP_ALIGNMENT_INCOMPATIBLE", "Evaluation association requires source-frame-index metadata alignment.");
  const scope = frameGroup.dataset_scope;
  const frameIndex = frameGroup.requested_alignment_reference?.value;
  if (!Number.isInteger(frameIndex)) throw new GroundTruthError("FRAME_GROUP_INDEX_INVALID", "Frame group requires an integer source frame index.");
  const matching = records.filter((record) => {
    if (record.data_mode !== "GROUND_TRUTH") throw new GroundTruthError("DATA_MODE_INVALID", "Evaluation association accepts only GROUND_TRUTH records.");
    for (const key of ["dataset_id", "dataset_revision", "site_id", "scene_id", "session_id"]) if (record.dataset_scope[key] !== scope[key]) throw new GroundTruthError("DATASET_SCOPE_MISMATCH", "Frame group and Ground Truth scopes differ.");
    return record.frame.source_frame_index === frameIndex;
  });
  return { association_method: "PUBLISHER_SOURCE_FRAME_INDEX_EVALUATION_JOIN", physical_synchronization: "UNVERIFIED", frame_index: frameIndex, records: matching };
}
