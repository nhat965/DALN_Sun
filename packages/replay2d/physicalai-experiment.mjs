import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const generated = fileURLToPath(new URL('../../reports/generated/physicalai-detection/', import.meta.url));
const runName = 'p2-01-stage-d2-full-02';
const sealSha = '75ac3e3b03f9c188fdcbd4cb2a020f6337840445321e990aaca18b47c4040938';
const manifestSha = 'c2e335fb75343fcb6c1c29f236cfce2699d0a5fe2af476f1d196ec5d5e892e47';
const scoreManifestSha = '9c48e85a06ed3c59c8ebce3d09cbc6f3070d62463fa8bd96c1fd8f24ed5930a2';
const semanticSha = '29634bd724c2b2b334ad30f8e02fd48f6f1e3ab3f6ed85f96ae314b614f88472';
const annotationDirectory = fileURLToPath(new URL(
  '../../reports/generated/physicalai-integration/p2-01-stage-cr-20261203/gt-revalidation-a/', import.meta.url));
const gtSha = '0aae621a4f86e2dfb57e09f3ecd86695439d59bbb8db57d714c6a01a63dfddb3';
const availabilitySha = '7778b89037b245616e1bb90d788a6f7f0a207cd8ba1cac05f519b28e3e5d8cbf';
const cameraIds = Array.from({ length: 10 }, (_, index) => `camera_${String(361 + index).padStart(4, '0')}`);
const image = { width: 1920, height: 1080, coordinate_space: 'MONO_ENCODED_PIXELS' };
const timebase = { numerator: 1, denominator: 15360, unit: 'second' };

function requireEvidence(condition, reason) {
  if (!condition) throw new Error(`PhysicalAI experiment: ${reason}`);
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function pinnedBytes(file, sha256, size) {
  const stat = statSync(file);
  requireEvidence(stat.isFile() && stat.size <= 64 * 1024 * 1024 &&
    (size === undefined || stat.size === size), `unexpected artifact size for ${path.basename(file)}`);
  const bytes = readFileSync(file);
  requireEvidence((size === undefined || bytes.length === size) && digest(bytes) === sha256,
    `artifact integrity mismatch for ${path.basename(file)}`);
  return bytes;
}

function rows(directory, artifact) {
  const { relative_path: file, integrity } = artifact;
  const bytes = pinnedBytes(path.join(directory, file), integrity.sha256, integrity.size_bytes);
  if (bytes.length === 0) {
    requireEvidence(integrity.record_count === 0, 'empty artifact record count mismatch');
    return [];
  }
  requireEvidence(bytes.at(-1) === 10, 'unterminated artifact');
  const records = bytes.toString('utf8').slice(0, -1).split('\n').map(line => JSON.parse(line));
  requireEvidence(records.length === integrity.record_count, 'artifact record count mismatch');
  return records;
}

function isSourceTimestamp(timestamp, index) {
  return timestamp.status === 'AVAILABLE' && timestamp.source === 'PRESENTATION_TIMESTAMP' &&
    timestamp.ticks === index * 512 && isDeepStrictEqual(timestamp.timebase, timebase);
}

function scoreRow(result, eligible, total) {
  const keys = ['ap50', 'ap50_95', 'precision', 'recall', 'f1'];
  const metrics = Object.fromEntries(keys.map(key => {
    const metric = result.metrics[key];
    requireEvidence(metric.status === 'EVALUATED' && Number.isFinite(metric.value) &&
      metric.value >= 0 && metric.value <= 1, `invalid evaluation metric ${key}`);
    return [key, metric.value];
  }));
  return { ...metrics, tp: result.counts.TP, fp: result.counts.FP, fn: result.counts.FN, eligible, total };
}

function attachGroundTruth(directory, cameras, scope) {
  const availability = 'annotation-availability.jsonl';
  const gt = 'gt.jsonl';
  const availabilityRows = rows(directory, { relative_path: availability, integrity: {
    sha256: availabilitySha, record_count: 3000, size_bytes: 3533205,
  } });
  const gtRows = rows(directory, { relative_path: gt, integrity: {
    sha256: gtSha, record_count: 18611, size_bytes: 30743117,
  } });
  const annotations = new Map();
  function bind(row) {
    const input = row.frame;
    const camera = cameras.get(input.camera_id);
    const frame = camera?.frames[input.source_frame_index];
    requireEvidence(frame && input.sensor_id === camera.binding.sensor_id && row.data_mode === 'GROUND_TRUTH' &&
      isDeepStrictEqual(row.dataset_scope, scope) && isSourceTimestamp(input.timestamp, input.source_frame_index),
    'annotation source or timestamp mismatch');
    return frame;
  }
  for (const row of availabilityRows) {
    const frame = bind(row);
    requireEvidence(!annotations.has(frame) && row.verified_negative === false &&
      row.completeness === 'UNRESOLVED', 'availability is duplicated or incompatible');
    annotations.set(frame, { status: row.annotation_status, count: row.observed_annotation_count, boxes: [] });
  }
  for (const row of gtRows) {
    const annotation = annotations.get(bind(row));
    const [x0, y0, x1, y1] = row.raw_box.arithmetic_xyxy;
    const values = [Math.max(0, x0), Math.max(0, y0), Math.min(image.width, x1), Math.min(image.height, y1)];
    requireEvidence(annotation && values.every(Number.isFinite) && values[0] < values[2] && values[1] < values[3],
      'invalid ground-truth box');
    annotation.boxes.push({ values });
  }
  let present = 0;
  for (const [frame, annotation] of annotations) {
    requireEvidence(annotation.count === annotation.boxes.length && annotation.status ===
      (annotation.count ? 'ANNOTATION_PRESENT_COMPLETENESS_UNRESOLVED' : 'ANNOTATION_ABSENT_COMPLETENESS_UNRESOLVED'),
    'annotation coverage mismatch');
    if (annotation.count) present++;
  }
  requireEvidence(annotations.size === 3000 && present === 2980, 'annotation population mismatch');
  for (const [frame, annotation] of annotations) {
    frame.ground_truth = { available: annotation.count > 0, boxes: annotation.boxes };
  }
}

export function loadPhysicalaiExperiment(evidenceDirectory = generated, { annotations = false } = {}) {
  const directory = path.join(evidenceDirectory, runName);
  const manifest = JSON.parse(pinnedBytes(path.join(directory, 'run-manifest.json'), manifestSha));
  const seal = JSON.parse(pinnedBytes(path.join(evidenceDirectory, `${runName}.seal-evidence`, 'seal.json'), sealSha));
  requireEvidence(seal.status === 'SEALED_FULL' && seal.full_receipt.run_manifest_sha256 === manifestSha &&
    seal.full_receipt.bundle_directory === directory && seal.full_receipt.images === 3000, 'seal mismatch');
  const scope = manifest.dataset_scope;
  requireEvidence(manifest.status === 'COMPLETE' && manifest.evidence_class === 'MODEL_PREDICTION' &&
    scope.scene_id === 'scene_041' && isDeepStrictEqual(manifest.selection,
      { kind: 'FULL', camera_ids: cameraIds, start: 0, end_exclusive: 300, stride: 1 }), 'run scope mismatch');

  const cameras = new Map(cameraIds.map(camera => [camera, {
    binding: { camera_id: camera, sensor_id: `${camera}:rgb`, video_id: `video:${camera}` },
    frames: Array(300).fill(null),
  }]));
  requireEvidence(manifest.coverage.relative_path === 'coverage.jsonl', 'invalid coverage path');
  for (const row of rows(directory, manifest.coverage)) {
    const camera = cameras.get(row.camera_id);
    const index = row.source_frame_index;
    requireEvidence(camera && Number.isSafeInteger(index) && index >= 0 && index < 300 && !camera.frames[index] &&
      isDeepStrictEqual(row.dataset_scope, scope) && isSourceTimestamp(row.timestamp, index) && row.reason === null &&
      Number.isSafeInteger(row.prediction_count) && row.prediction_count >= 0 && row.prediction_count <= 300 &&
      row.status === (row.prediction_count ? 'PROCESSED_DETECTIONS' : 'PROCESSED_EMPTY'), 'invalid coverage row');
    camera.frames[index] = { source_frame_index: index, timestamp: row.timestamp,
      observation: { status: row.status, boxes: [], reason: null }, coverage: row };
  }
  requireEvidence([...cameras.values()].every(camera => camera.frames.every(Boolean)), 'coverage is incomplete');

  const expectedShards = new Set(cameraIds.flatMap(camera => Array.from({ length: 30 },
    (_, index) => `shards/${camera}-${String(index).padStart(3, '0')}.jsonl`)));
  let detections = 0;
  const idsByFrame = new Map();
  for (const shard of manifest.shards) {
    requireEvidence(expectedShards.delete(shard.relative_path) && shard.producer.kind === 'MODEL' &&
      isDeepStrictEqual(shard.dataset_scope, scope), 'invalid prediction shard');
    for (const row of rows(directory, shard)) {
      const input = row.frame;
      const camera = cameras.get(input.camera_id);
      const index = input.source_frame_index;
      const frame = camera?.frames[index];
      const { bounding_box: box, detection_score: score } = row.payload;
      const { format, values, coordinate_space: space, image_width: width, image_height: height } = box;
      requireEvidence(frame && input.sensor_id === camera.binding.sensor_id && input.video_asset_id === camera.binding.video_id &&
        isSourceTimestamp(input.timestamp, index) && isDeepStrictEqual(row.dataset_scope, scope) &&
        row.data_mode === 'PREDICTED' && row.record_type === 'DETECTION' && row.producer.kind === 'MODEL' &&
        row.provenance.classification === 'SYNTHETIC' && row.schema_version === '1.2.0' &&
        shard.relative_path === `shards/${input.camera_id}-${String(Math.floor(index / 10)).padStart(3, '0')}.jsonl` &&
        format === 'XYXY' && space === image.coordinate_space && width === image.width && height === image.height &&
        values.length === 4 && values.every(Number.isFinite) &&
        values[0] >= 0 && values[1] >= 0 && values[2] <= width && values[3] <= height &&
        values[0] < values[2] && values[1] < values[3], 'invalid source-aligned prediction');
      const confidence = score?.status === 'AVAILABLE' ? score.value : null;
      requireEvidence(confidence === null || Number.isFinite(confidence) && confidence >= 0 && confidence <= 1,
        'invalid prediction confidence');
      frame.observation.boxes.push({ values, score: confidence });
      if (!idsByFrame.has(frame)) idsByFrame.set(frame, []);
      idsByFrame.get(frame).push(row.record_id);
      detections++;
    }
  }
  requireEvidence(expectedShards.size === 0, 'prediction shard set is incomplete');
  for (const camera of cameras.values()) {
    for (const frame of camera.frames) {
      const ids = idsByFrame.get(frame) ?? [];
      const unique = new Set(ids);
      const sorted = [...unique].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
      requireEvidence(unique.size === ids.length && ids.length === frame.coverage.prediction_count &&
        digest(sorted.map(id => id + '\n').join('')) === frame.coverage.prediction_ids_sha256,
      'prediction coverage mismatch');
      delete frame.coverage;
    }
  }

  const resultDirectory = path.join(evidenceDirectory, `${runName}.scoring-a`);
  const marker = JSON.parse(pinnedBytes(path.join(resultDirectory, 'evaluation-manifest.json'), scoreManifestSha));
  const result = JSON.parse(pinnedBytes(path.join(resultDirectory, 'results.json'), marker.results_sha256));
  requireEvidence(marker.status === 'COMPLETE' && marker.semantic_sha256 === semanticSha &&
    result.semantic_sha256 === semanticSha && result.input_bundle_byte_sha256 === manifestSha &&
    result.scientific_evaluation === 'ANNOTATION_RELATIVE_EVALUATED' &&
    isDeepStrictEqual(result.provenance.dataset_scope, scope), 'evaluation binding mismatch');
  const numeric = result.results;
  const eligible = Object.values(numeric.eligible_images_by_camera).reduce((sum, count) => sum + count, 0);
  requireEvidence(numeric.image_count === 3000 && eligible === 2980 && numeric.exclusions.images === 20 &&
    detections === numeric.policies.B_IMAGE_CLIPPED.pooled.counts.predictions + numeric.exclusions.predictions,
  'evaluation population mismatch');
  const policies = ['B_IMAGE_CLIPPED', 'A_RAW_GT_SAME_PREDICTIONS'].map(id => {
    const policy = numeric.policies[id];
    return { id, pooled: scoreRow(policy.pooled, eligible, numeric.image_count),
      cameras: Object.fromEntries(cameraIds.map((camera, index) =>
        [camera, scoreRow(policy.per_camera[index], numeric.eligible_images_by_camera[index], 300)])) };
  });
  let groundTruthAvailable = false;
  if (annotations) {
    try {
      attachGroundTruth(annotationDirectory, cameras, scope);
      groundTruthAvailable = true;
    } catch {
      // The prediction-only demo is still available without verified annotation inputs.
    }
  }
  return {
    contract_id: 'smartstore-physicalai-experiment-view-1.0.0',
    evidence_class: 'MODEL_PREDICTION', provenance: 'SYNTHETIC', scope, image, nominal_playback_hz: 30,
    scientific_accuracy_status: result.scientific_evaluation, physical_synchronization_status: 'UNVERIFIED',
    ground_truth_available: groundTruthAvailable,
    cameras: [...cameras.values()], evaluation: { manifest_sha256: manifestSha, semantic_sha256: semanticSha,
      processed_frames: numeric.image_count, eligible_frames: eligible, excluded_frames: numeric.exclusions.images,
      detections, gt_boxes: numeric.policies.B_IMAGE_CLIPPED.pooled.counts.GT, policies },
  };
}
