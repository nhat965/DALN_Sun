import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { validateRelativeAssetPath } from "../dataset_validation/secure_path.mjs";

export const CONTRACT_VERSION = "1.0.0";
export const SUPPORTED_PREDICTION_VERSIONS = Object.freeze(["1.0.0", "1.1.0", "1.2.0"]);
const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
const schemaDirectory = path.resolve(moduleDirectory, "../../schemas");
const schemaFiles = Object.freeze({
  common: "contract-common-1.0.0.schema.json",
  common_1_1: "contract-common-1.1.0.schema.json",
  prediction_1_2: "prediction-record-1.2.0.schema.json",
  artifact_1_2: "prediction-artifact-manifest-1.2.0.schema.json",
  physicalai_gt: "physicalai-gt-observation-1.0.0.schema.json",
  physicalai_availability: "physicalai-annotation-availability-1.0.0.schema.json",
  physicalai_artifact: "physicalai-source-artifact-1.0.0.schema.json",
  prediction_1_0: "prediction-record-1.0.0.schema.json",
  prediction_1_1: "prediction-record-1.1.0.schema.json",
  artifact_1_0: "prediction-artifact-manifest-1.0.0.schema.json",
  artifact_1_1: "prediction-artifact-manifest-1.1.0.schema.json",
  analytics: "analytics-record-1.0.0.schema.json",
  analytics_artifact: "analytics-artifact-manifest-1.0.0.schema.json",
  zone_config: "zone-config-1.0.0.schema.json",
  experiment: "experiment-contract-1.0.0.schema.json",
  evaluation: "evaluation-result-1.0.0.schema.json",
  evaluation_1_1: "evaluation-result-1.1.0.schema.json",
  detection_coverage: "physicalai-detection-coverage-1.0.0.schema.json",
  detection_run: "physicalai-detection-run-1.0.0.schema.json",
  detection_fixture: "physicalai-detection-fixture-1.0.0.schema.json",
  ground_truth: "ground-truth-trajectory-1.0.0.schema.json"
});

export const contractSchemas = Object.freeze(Object.fromEntries(
  Object.entries(schemaFiles).map(([name, file]) => [name, JSON.parse(fs.readFileSync(path.join(schemaDirectory, file), "utf8"))])
));

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, formats: { "date-time": true } });
ajv.addSchema(contractSchemas.common);
ajv.addSchema(contractSchemas.common_1_1);
const validators = Object.freeze({
  prediction: Object.freeze({
    "1.0.0": ajv.compile(contractSchemas.prediction_1_0),
    "1.1.0": ajv.compile(contractSchemas.prediction_1_1),
    "1.2.0": ajv.compile(contractSchemas.prediction_1_2),
  }),
  artifact: Object.freeze({
    "1.0.0": ajv.compile(contractSchemas.artifact_1_0),
    "1.1.0": ajv.compile(contractSchemas.artifact_1_1),
    "1.2.0": ajv.compile(contractSchemas.artifact_1_2),
  }),
  analytics: Object.freeze({ "1.0.0": ajv.compile(contractSchemas.analytics) }),
  analytics_artifact: Object.freeze({ "1.0.0": ajv.compile(contractSchemas.analytics_artifact) }),
  zone_config: Object.freeze({ "1.0.0": ajv.compile(contractSchemas.zone_config) }),
  experiment: Object.freeze({ "1.0.0": ajv.compile(contractSchemas.experiment) }),
  evaluation: Object.freeze({ "1.0.0": ajv.compile(contractSchemas.evaluation), "1.1.0": ajv.compile(contractSchemas.evaluation_1_1) }),
  detection_coverage: Object.freeze({ "1.0.0": ajv.compile(contractSchemas.detection_coverage) }),
  detection_run: Object.freeze({ "1.0.0": ajv.compile(contractSchemas.detection_run) }),
  detection_fixture: Object.freeze({ "1.0.0": ajv.compile(contractSchemas.detection_fixture) }),
  ground_truth: Object.freeze({ "1.0.0": ajv.compile(contractSchemas.ground_truth) }),
  physicalai_gt: Object.freeze({ "1.0.0": ajv.compile(contractSchemas.physicalai_gt) }),
  physicalai_availability: Object.freeze({ "1.0.0": ajv.compile(contractSchemas.physicalai_availability) }),
  physicalai_artifact: Object.freeze({ "1.0.0": ajv.compile(contractSchemas.physicalai_artifact) }),
});

const SECRET_KEY = /(?:^|[_-])(api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|private[_-]?key|credential)(?:$|[_-])/i;
const MAX_DEPTH = 32;
const MAX_NODES = 100_000;
const MAX_STRING_LENGTH = 1_000_000;

export class ContractValidationError extends Error {
  constructor(code, message, details = null) {
    super(message); this.name = "ContractValidationError"; this.code = code; this.details = details;
  }
}

function structuralErrors(validator) {
  return (validator.errors ?? []).map((error) => ({
    code: `STRUCTURAL_${String(error.keyword).toUpperCase()}`,
    path: error.instancePath,
    message: error.message,
    params: error.params
  }));
}

function inspectValue(value, semantic, pathValue = "$", depth = 0, counter = { value: 0 }) {
  counter.value += 1;
  if (counter.value > MAX_NODES) semantic.push({ code: "OBJECT_TOO_COMPLEX", path: pathValue, message: `Contract exceeds ${MAX_NODES} nodes.` });
  if (depth > MAX_DEPTH) semantic.push({ code: "OBJECT_TOO_DEEP", path: pathValue, message: `Contract exceeds depth ${MAX_DEPTH}.` });
  if (typeof value === "number" && !Number.isFinite(value)) semantic.push({ code: "NON_FINITE_NUMBER", path: pathValue, message: "NaN and Infinity are forbidden." });
  if (typeof value === "string" && value.length > MAX_STRING_LENGTH) semantic.push({ code: "STRING_TOO_LARGE", path: pathValue, message: `String exceeds ${MAX_STRING_LENGTH} characters.` });
  if (!value || typeof value !== "object" || depth > MAX_DEPTH || counter.value > MAX_NODES) return;
  for (const [key, child] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) semantic.push({ code: "SENSITIVE_FIELD_FORBIDDEN", path: `${pathValue}.${key}`, message: "Secret-bearing fields are forbidden in contracts." });
    inspectValue(child, semantic, `${pathValue}.${key}`, depth + 1, counter);
  }
}

function sameScope(left, right) {
  return ["dataset_id", "dataset_revision", "site_id", "scene_id", "session_id"].every((key) => left?.[key] === right?.[key]);
}

function validateBbox(record, semantic) {
  const bbox = record.payload?.bounding_box;
  const frame = record.frame;
  if (!bbox || !frame) return;
  const [x1, y1, x2, y2] = bbox.values;
  if (!(x1 < x2 && y1 < y2)) semantic.push({ code: "BBOX_DEGENERATE", path: "$.payload.bounding_box.values", message: "XYXY must have strictly positive width and height." });
  if (x1 < 0 || y1 < 0 || x2 > bbox.image_width || y2 > bbox.image_height) semantic.push({ code: "BBOX_OUT_OF_BOUNDS", path: "$.payload.bounding_box.values", message: "Canonical bounding boxes must be within observation image bounds." });
  if (bbox.image_width !== frame.image.width || bbox.image_height !== frame.image.height) semantic.push({ code: "BBOX_IMAGE_MISMATCH", path: "$.payload.bounding_box", message: "Bounding-box and observation image dimensions differ." });
  if (bbox.coordinate_space !== frame.image.coordinate_space) semantic.push({ code: "BBOX_COORDINATE_MISMATCH", path: "$.payload.bounding_box.coordinate_space", message: "Bounding box must be mapped back to the observation coordinate space." });
  if (bbox.clipping_policy === "CLIP_RECORDED") {
    const [ux1, uy1, ux2, uy2] = bbox.unclipped_values;
    if (ux1 >= 0 && uy1 >= 0 && ux2 <= bbox.image_width && uy2 <= bbox.image_height) semantic.push({ code: "CLIP_PROVENANCE_INCONSISTENT", path: "$.payload.bounding_box.unclipped_values", message: "Recorded unclipped box does not require clipping." });
  }
}

function validateObservationPoint(record, semantic) {
  const point = record.payload?.observation_point;
  const frame = record.frame;
  if (point?.status !== "AVAILABLE" || !frame) return;
  const [x, y] = point.values;
  if (x < 0 || y < 0 || x > frame.image.width || y > frame.image.height) semantic.push({ code: "OBSERVATION_POINT_OUT_OF_BOUNDS", path: "$.payload.observation_point.values", message: "Observation point must be within the declared observation image bounds." });
  if (point.coordinate_space !== frame.image.coordinate_space) semantic.push({ code: "OBSERVATION_POINT_COORDINATE_MISMATCH", path: "$.payload.observation_point.coordinate_space", message: "Observation point must be mapped to the observation coordinate space." });
}

function predictionSemantics(document, semantic) {
  if (document.frame?.synchronization_status === "VERIFIED_PHYSICAL" && document.frame.timestamp?.source !== "VERIFIED_PHYSICAL_TIMESTAMP") semantic.push({ code: "PHYSICAL_SYNC_EVIDENCE_MISSING", path: "$.frame", message: "Verified physical synchronization requires a verified physical timestamp source." });
  if (document.data_mode === "SYNTHETIC" && document.provenance?.classification !== "SYNTHETIC") semantic.push({ code: "DATA_MODE_PROVENANCE_MISMATCH", path: "$.provenance.classification", message: "Synthetic records require synthetic provenance." });
  if (document.record_type === "DETECTION" || document.record_type === "LOCAL_TRACK_OBSERVATION") {
    validateBbox(document, semantic);
    validateObservationPoint(document, semantic);
  }
  if (document.record_type === "LOCAL_TRACK_OBSERVATION") {
    const scope = document.payload.track_scope;
    if (scope.dataset_id !== document.dataset_scope.dataset_id || scope.session_id !== document.dataset_scope.session_id || scope.camera_id !== document.frame.camera_id || scope.sensor_id !== document.frame.sensor_id) semantic.push({ code: "TRACK_SCOPE_MISMATCH", path: "$.payload.track_scope", message: "Local-track scope must match dataset, frame camera, and sensor identity." });
  }
  if (document.record_type === "SPATIAL_OBSERVATION") {
    const payload = document.payload;
    if (payload.local_track_identity) {
      const scope = payload.local_track_identity.track_scope;
      if (scope.dataset_id !== document.dataset_scope.dataset_id
          || scope.session_id !== document.dataset_scope.session_id
          || scope.camera_id !== document.frame.camera_id
          || scope.sensor_id !== document.frame.sensor_id) {
        semantic.push({ code: "SPATIAL_TRACK_SCOPE_MISMATCH", path: "$.payload.local_track_identity.track_scope", message: "Spatial local-track scope must match dataset and frame identity." });
      }
    }
    if (payload.observation_point?.status === "AVAILABLE"
        && payload.observation_point.coordinate_space !== document.frame.image.coordinate_space) {
      semantic.push({ code: "SPATIAL_OBSERVATION_POINT_SPACE_MISMATCH", path: "$.payload.observation_point.coordinate_space", message: "Spatial observation point must use the source frame coordinate space." });
    }
    if (payload.localization_status === "VALID_INTERSECTION") {
      if (payload.constraint_ref.provenance_status !== "VERIFIED") semantic.push({ code: "VALID_SPATIAL_CONSTRAINT_UNVERIFIED", path: "$.payload.constraint_ref", message: "A valid position requires verified constraint provenance." });
      if (payload.position.coordinate_frame !== payload.constraint_ref.frame || payload.position.unit !== payload.constraint_ref.unit) semantic.push({ code: "SPATIAL_FRAME_UNIT_MISMATCH", path: "$.payload.position", message: "Position frame and unit must match the explicit constraint." });
    }
  }
  if (document.record_type === "APPEARANCE_EVIDENCE") {
    const payload = document.payload;
    if (payload.local_track_identity) {
      const scope = payload.local_track_identity.track_scope;
      if (scope.dataset_id !== document.dataset_scope.dataset_id
          || scope.session_id !== document.dataset_scope.session_id
          || scope.camera_id !== document.frame.camera_id
          || scope.sensor_id !== document.frame.sensor_id) {
        semantic.push({ code: "APPEARANCE_TRACK_SCOPE_MISMATCH", path: "$.payload.local_track_identity.track_scope", message: "Appearance local-track scope must match dataset and frame identity." });
      }
    }
    if (payload.crop && payload.crop.coordinate_space !== document.frame.image.coordinate_space) semantic.push({ code: "APPEARANCE_CROP_SPACE_MISMATCH", path: "$.payload.crop.coordinate_space", message: "Appearance crop must use the source frame coordinate space." });
    if (payload.quality_status === "VALID" && payload.normalization_policy !== "L2") semantic.push({ code: "APPEARANCE_NORMALIZATION_REQUIRED", path: "$.payload.normalization_policy", message: "Valid P1-07 appearance evidence must be L2-normalized." });
  }
  if (document.record_type === "FUSED_POSITION" && document.producer?.producer_id === "fusion:geometric-late-fusion-baseline") {
    const payload = document.payload;
    for (const field of ["configuration_ref", "timeline_id", "physical_synchronization_status", "estimate_state", "duplicate_suppression", "reliability", "uncertainty", "spatial_consistency"]) {
      if (!(field in payload)) semantic.push({ code: "P2_03_FUSION_FIELD_REQUIRED", path: `$.payload.${field}`, message: `P2-03 fused positions require '${field}'.` });
    }
    if (payload.fusion_status === "VALID" && !payload.fusion_method) semantic.push({ code: "P2_03_FUSION_METHOD_REQUIRED", path: "$.payload.fusion_method", message: "Valid P2-03 fused positions require an explicit method." });
    if (payload.fusion_method === "SINGLE_SOURCE_PASSTHROUGH" && payload.source_spatial_observation_refs.length !== 1) semantic.push({ code: "P2_03_SINGLETON_SOURCE_COUNT_INVALID", path: "$.payload.source_spatial_observation_refs", message: "Singleton pass-through requires exactly one unique spatial source." });
    if (payload.duplicate_suppression && payload.duplicate_suppression.input_count !== payload.duplicate_suppression.unique_count + payload.duplicate_suppression.suppressed_count) semantic.push({ code: "P2_03_DUPLICATE_ACCOUNTING_INVALID", path: "$.payload.duplicate_suppression", message: "Duplicate accounting must balance." });
  }
  if (document.record_type === "GLOBAL_TRAJECTORY_POINT" && document.producer?.producer_id === "fusion:geometric-late-fusion-baseline") {
    const payload = document.payload;
    for (const field of ["timeline_id", "physical_synchronization_status", "continuity_segment_id", "observation_state", "missing_reason", "gap", "continuity_break_reason"]) {
      if (!(field in payload)) semantic.push({ code: "P2_03_TRAJECTORY_FIELD_REQUIRED", path: `$.payload.${field}`, message: `P2-03 trajectory points require '${field}'.` });
    }
    if (payload.observation_state === "MISSING" && payload.fused_position_ref) semantic.push({ code: "P2_03_MISSING_POSITION_FORBIDDEN", path: "$.payload.fused_position_ref", message: "Missing trajectory points cannot reference a fabricated fused position." });
    if (payload.observation_state !== "MISSING" && !payload.fused_position_ref) semantic.push({ code: "P2_03_ACTIVE_POSITION_REQUIRED", path: "$.payload.fused_position_ref", message: "Observed or derived P2-03 trajectory points require a fused position reference." });
    if (payload.observation_state === "MISSING" && payload.missing_reason === "NOT_APPLICABLE") semantic.push({ code: "P2_03_MISSING_REASON_REQUIRED", path: "$.payload.missing_reason", message: "Missing observations require an explicit evidence-absence reason." });
    if (payload.observation_state !== "MISSING" && payload.missing_reason !== "NOT_APPLICABLE") semantic.push({ code: "P2_03_NON_MISSING_REASON_FORBIDDEN", path: "$.payload.missing_reason", message: "Observed or derived points must use NOT_APPLICABLE as missing reason." });
    if (payload.observation_state === "MISSING" && payload.gap?.duration < 1) semantic.push({ code: "P2_03_MISSING_GAP_INVALID", path: "$.payload.gap.duration", message: "Missing observations require a positive frame-gap duration." });
    if (payload.observation_state !== "MISSING" && payload.gap?.duration !== 0) semantic.push({ code: "P2_03_ACTIVE_GAP_INVALID", path: "$.payload.gap.duration", message: "Observed or derived points require a zero missing-gap duration." });
  }
}

function artifactSemantics(document, semantic) {
  try { validateRelativeAssetPath(document.relative_path); }
  catch (error) { semantic.push({ code: error.code ?? "ARTIFACT_PATH_INVALID", path: "$.relative_path", message: error.message }); }
  if (document.relative_path?.includes("\\")) semantic.push({ code: "ARTIFACT_PATH_SEPARATOR_INVALID", path: "$.relative_path", message: "Artifact contracts use portable forward-slash paths." });
}

function analyticsSemantics(document, semantic) {
  const payload = document.payload;
  if (document.record_type === "PATH_FEATURE") {
    if (payload.valid_position_count > payload.source_observation_count) semantic.push({ code: "ANALYTICS_COVERAGE_COUNT_INVALID", path: "$.payload.valid_position_count", message: "Valid positions cannot exceed source observations." });
    if (payload.observed_interval_count === 0 && payload.mean_observed_speed.status === "AVAILABLE") semantic.push({ code: "ANALYTICS_SPEED_ZERO_DENOMINATOR", path: "$.payload.mean_observed_speed", message: "Mean speed is unavailable without a positive observed duration." });
  }
  if (document.record_type === "OCCUPANCY_OBSERVATION") {
    if (payload.valid_position_observations > payload.anonymous_global_id_observation_count) semantic.push({ code: "ANALYTICS_OCCUPANCY_COUNT_INVALID", path: "$.payload.valid_position_observations", message: "Valid observations cannot exceed anonymous-ID observations in one camera/timestamp scope." });
  }
  if (document.record_type === "ZONE_MEMBERSHIP" && payload.membership_state === "MISSING" && payload.zone_ids.length !== 0) semantic.push({ code: "ANALYTICS_MISSING_ZONE_FORBIDDEN", path: "$.payload.zone_ids", message: "Missing positions cannot claim zone membership." });
}

function experimentSemantics(document, semantic) {
  const componentRoles = document.components?.map((component) => component.component_role) ?? [];
  if (new Set(componentRoles).size !== componentRoles.length) semantic.push({ code: "DUPLICATE_COMPONENT_ROLE", path: "$.components", message: "Each canonical component role may appear once." });
  const artifactIds = [...(document.input_artifacts ?? []), ...(document.output_artifacts ?? [])].map((item) => item.artifact_id);
  if (new Set(artifactIds).size !== artifactIds.length) semantic.push({ code: "DUPLICATE_ARTIFACT_REFERENCE", path: "$.input_artifacts", message: "Input/output artifact identities must be unique." });
  const selection = document.dataset_selection?.frame_selection;
  if (selection?.method === "RANGE" && !(Number.isInteger(selection.start_inclusive) && Number.isInteger(selection.end_exclusive) && selection.start_inclusive < selection.end_exclusive)) semantic.push({ code: "FRAME_RANGE_INVALID", path: "$.dataset_selection.frame_selection", message: "RANGE requires start_inclusive < end_exclusive." });
  if (selection?.method === "EXPLICIT" && !selection.indices_artifact_ref) semantic.push({ code: "FRAME_SELECTION_ARTIFACT_REQUIRED", path: "$.dataset_selection.frame_selection", message: "EXPLICIT selection requires an indices artifact." });
  if (["ALL", "NOT_APPLICABLE"].includes(selection?.method) && ("start_inclusive" in selection || "end_exclusive" in selection || "indices_artifact_ref" in selection)) semantic.push({ code: "FRAME_SELECTION_FIELDS_NOT_APPLICABLE", path: "$.dataset_selection.frame_selection", message: "Frame selection contains fields not applicable to its method." });
  if (document.execution?.status === "COMPLETED" && document.execution.scientific_acceptance === "NOT_EVALUATED" && document.output_artifacts.length === 0) semantic.push({ code: "COMPLETED_OUTPUT_MISSING", path: "$.output_artifacts", message: "A completed run must reference its output artifacts even when scientific acceptance is not evaluated." });
}

function evaluationSemantics(document, semantic) {
  if (document.schema_version === "1.1.0") {
    const d = document.detection_context, c = d.counts;
    const fail = (code) => semantic.push({code, path:"$.detection_context", message:code});
    if (!sameScope(document.dataset_scope,d.dataset_scope)) fail("DETECTION_RESULT_SCOPE_MISMATCH");
    if (document.protocol !== d.box_policy) fail("DETECTION_RESULT_POLICY_MISMATCH");
    if (c.TP+c.FP !== c.predictions || c.TP+c.FN !== c.GT) fail("DETECTION_RESULT_COUNT_MISMATCH");
    if (d.evidence_class === "SYNTHETIC_FIXTURE" && (document.dataset_split !== "SYNTHETIC_FIXTURE" || document.dataset_scope.dataset_id !== "synthetic-d1-detection-fixture")) fail("DETECTION_FIXTURE_RESULT_CONTAMINATION");
    if (d.evidence_class === "MODEL_PREDICTION" && (document.dataset_split !== "VALIDATION" || document.dataset_scope.dataset_id !== "physicalai-smartspaces-mtmc2024-scene041")) fail("DETECTION_SOURCE_RESULT_CONTAMINATION");
    if ((d.scope_kind === "CAMERA") !== (d.camera_ordinal !== null)) fail("DETECTION_CAMERA_SCOPE_MISMATCH");
    if (d.scope_kind === "MACRO" && (d.defined_cameras === null || d.total_cameras === null || d.defined_cameras > d.total_cameras || Object.keys(d.undefined_cameras).length !== d.total_cameras-d.defined_cameras)) fail("DETECTION_MACRO_DEFINEDNESS_MISMATCH");
  }
  if (document.status === "EVALUATED" && document.coordinate_representation.prediction_space !== document.coordinate_representation.ground_truth_space) semantic.push({ code: "EVALUATION_COORDINATE_INCOMPATIBLE", path: "$.coordinate_representation", message: "Evaluated metrics require an explicit compatible coordinate representation." });
  if (document.status === "EVALUATED" && document.prediction_artifact.artifact_id === document.ground_truth_artifact.artifact_id) semantic.push({ code: "GROUND_TRUTH_PREDICTION_ALIAS", path: "$.ground_truth_artifact", message: "Prediction and ground-truth artifacts must be distinct." });
}


function physicalaiSemantics(document, semantic) {
  const frame=document.frame;
  const fail=(code,path,message)=>semantic.push({code,path,message});
  if(frame.sensor_id!==`${frame.camera_id}:rgb` || frame.publisher_camera_id!==Number(frame.camera_id.split('_')[1])) fail("PHYSICALAI_CAMERA_BINDING_INVALID","$.frame","Canonical and publisher camera binding disagree.");
  if(frame.timestamp.status!=="AVAILABLE" || frame.timestamp.source!=="PRESENTATION_TIMESTAMP" || frame.timestamp.ticks!==frame.source_frame_index*512 || frame.timestamp.timebase?.numerator!==1 || frame.timestamp.timebase?.denominator!==15360 || frame.timestamp.timebase?.unit!=="second") fail("PHYSICALAI_TIMELINE_INVALID","$.frame.timestamp","Source PTS binding differs from the verified pilot.");
  if(document.record_type==="PHYSICALAI_ANNOTATION_AVAILABILITY") {
    const status=document.annotation_status,count=document.observed_annotation_count;
    if(status==="VERIFIED_NEGATIVE" || (status==="ANNOTATION_PRESENT_COMPLETENESS_UNRESOLVED" && count===0) || (status==="ANNOTATION_ABSENT_COMPLETENESS_UNRESOLVED" && count!==0)) fail("ANNOTATION_COMPLETENESS_UNVERIFIED","$.annotation_status","No verified-negative protocol exists for this source; annotation presence does not establish completeness.");
    return;
  }
  const box=document.raw_box,[x,y,w,h]=box.xywh;
  if(w<=0 || h<=0 || box.arithmetic_xyxy.some((v,i)=>v!==[x,y,x+w,y+h][i])) fail("PHYSICALAI_RAW_BOX_INVALID","$.raw_box","Raw XYWH must stay positive and arithmetic extents must remain traceable.");
  const boundary=x+w<=0 || y+h<=0 || x>=1920 || y>=1080 ? "FULLY_OUTSIDE" : x<0 || y<0 || x+w>1920 || y+h>1080 ? "PARTIALLY_OUTSIDE" : x===0 || y===0 || x+w===1920 || y+h===1080 ? "TOUCHING_BOUNDARY" : "INSIDE";
  if(boundary!==box.boundary_status) fail("PHYSICALAI_BOUNDARY_ACCOUNTING_INVALID","$.raw_box","Boundary status does not match the preserved raw box.");
  const raw=document.source_annotation.raw_fields.map(Number);
  if(raw.some(v=>!Number.isFinite(v)) || raw[0]!==frame.publisher_camera_id || raw[1]!==document.publisher_object_id || raw[2]!==frame.source_frame_index || box.xywh.some((v,i)=>v!==raw[i+3]) || document.raw_world.xy.some((v,i)=>v!==raw[i+7])) fail("PHYSICALAI_RAW_PROVENANCE_MISMATCH","$.source_annotation.raw_fields","Normalized values must exactly preserve the publisher numeric tuple.");
  if(document.camera_scoped_gt_id!==`gt:${document.dataset_scope.session_id}:${frame.camera_id}:${document.publisher_object_id}`) fail("PHYSICALAI_GT_SCOPE_INVALID","$.camera_scoped_gt_id","GT camera-scoped identity is not a prediction ID.");
}

export function validateContract(kind, document) {
  const family = validators[kind];
  if (!family) throw new ContractValidationError("CONTRACT_KIND_UNSUPPORTED", `Unsupported contract kind '${kind}'.`);
  const semantic = [];
  inspectValue(document, semantic);
  const declaredVersion = document?.schema_version;
  const validator = family[declaredVersion];
  if (!validator) {
    semantic.push({ code: "CONTRACT_VERSION_UNSUPPORTED", path: "$.schema_version", message: `Unsupported ${kind} schema version '${declaredVersion ?? "missing"}'.` });
    return { ok: false, kind, schema_version: declaredVersion ?? null, structural_errors: [], semantic_errors: semantic };
  }
  const structurallyValid = validator(document);
  if (structurallyValid) {
    if (kind === "prediction") predictionSemantics(document, semantic);
    if (kind === "prediction" && document.schema_version === "1.2.0") {
      const visit = value => {
        if (typeof value === "string" && /^(gt:|gtavail:)/.test(value)) semantic.push({code:"GT_IDENTITY_IN_PREDICTION",path:"$",message:"GT namespaces are forbidden in prediction1.2 inputs and references."});
        if (value && typeof value === "object") for (const [key,child] of Object.entries(value)) {
          if (/^(publisher_(object|track)_id|camera_scoped_gt_id|source_annotation|raw_world|raw_box)$/.test(key)) semantic.push({code:"GT_FIELD_IN_PREDICTION",path:"$",message:"Publisher GT fields are evaluation-only."});
          visit(child);
        }
      };visit(document);
    }
    if (["physicalai_gt", "physicalai_availability"].includes(kind)) physicalaiSemantics(document, semantic);
    if (kind === "physicalai_artifact") artifactSemantics(document, semantic);
    if (kind === "artifact") artifactSemantics(document, semantic);
    if (kind === "analytics") analyticsSemantics(document, semantic);
    if (kind === "analytics_artifact") artifactSemantics(document, semantic);
    if (kind === "experiment") experimentSemantics(document, semantic);
    if (kind === "evaluation") evaluationSemantics(document, semantic);
  }
  return { ok: Boolean(structurallyValid) && semantic.length === 0, kind, schema_version: declaredVersion, structural_errors: structuralErrors(validator), semantic_errors: semantic };
}

export const validatePredictionRecord = (document) => validateContract("prediction", document);
export const validateArtifactManifest = (document) => validateContract("artifact", document);
export const validateExperimentContract = (document) => validateContract("experiment", document);
export const validateEvaluationResult = (document) => validateContract("evaluation", document);
export const validateGroundTruthRecord = (document) => validateContract("ground_truth", document);
export const validateAnalyticsRecord = (document) => validateContract("analytics", document);
export const validateAnalyticsArtifactManifest = (document) => validateContract("analytics_artifact", document);
export const validateZoneConfig = (document) => validateContract("zone_config", document);

export function assertValidContract(kind, document) {
  const result = validateContract(kind, document);
  if (!result.ok) throw new ContractValidationError("CONTRACT_INVALID", `${kind} contract validation failed.`, result);
  return document;
}

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalValue(value[key])]));
}

export function serializePredictionRecord(record) {
  assertValidContract("prediction", record);
  return `${JSON.stringify(canonicalValue(record))}\n`;
}

export function serializeAnalyticsRecord(record) {
  const result = validateAnalyticsRecord(record);
  if (!result.ok) throw new ContractValidationError("CONTRACT_INVALID", "analytics contract validation failed.", result);
  return `${JSON.stringify(canonicalValue(record))}\n`;
}

export async function validatePredictionJsonlStream(readable, artifactManifest, { maxLineBytes = 1024 * 1024, maxRecords = 1_000_000 } = {}) {
  assertValidContract("artifact", artifactManifest);
  if (!readable || typeof readable[Symbol.asyncIterator] !== "function") throw new ContractValidationError("STREAM_INVALID", "A readable async byte stream is required.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const hash = crypto.createHash("sha256");
  const ids = new Set();
  let buffer = "";
  let count = 0;
  let bytes = 0;
  let lineNumber = 0;

  const validateLine = (line) => {
    lineNumber += 1;
    if (line.length === 0) throw new ContractValidationError("JSONL_EMPTY_LINE", `Empty line ${lineNumber} is forbidden.`);
    if (Buffer.byteLength(line, "utf8") > maxLineBytes) throw new ContractValidationError("JSONL_LINE_TOO_LARGE", `Line ${lineNumber} exceeds ${maxLineBytes} bytes.`);
    let record;
    try { record = JSON.parse(line); }
    catch (error) { throw new ContractValidationError("JSONL_MALFORMED", `Line ${lineNumber} is invalid JSON.`, error.message); }
    const validation = validatePredictionRecord(record);
    if (!validation.ok) throw new ContractValidationError("JSONL_RECORD_INVALID", `Line ${lineNumber} failed validation.`, validation);
    if (record.schema_version !== artifactManifest.record_schema_version) throw new ContractValidationError("ARTIFACT_RECORD_SCHEMA_MISMATCH", `Line ${lineNumber} schema version does not match the artifact manifest.`);
    if (record.record_type !== artifactManifest.record_type) throw new ContractValidationError("ARTIFACT_RECORD_TYPE_MISMATCH", `Line ${lineNumber} has the wrong record type.`);
    if (record.data_mode !== artifactManifest.data_mode) throw new ContractValidationError("ARTIFACT_DATA_MODE_MISMATCH", `Line ${lineNumber} has the wrong data mode.`);
    if (!sameScope(record.dataset_scope, artifactManifest.dataset_scope)) throw new ContractValidationError("ARTIFACT_DATASET_SCOPE_MISMATCH", `Line ${lineNumber} has the wrong dataset scope.`);
    if (ids.has(record.record_id)) throw new ContractValidationError("DUPLICATE_RECORD_ID", `Duplicate record_id '${record.record_id}'.`);
    ids.add(record.record_id);
    count += 1;
    if (count > maxRecords) throw new ContractValidationError("JSONL_RECORD_LIMIT", `Artifact exceeds ${maxRecords} records.`);
  };

  try {
    for await (const chunkValue of readable) {
      const chunk = typeof chunkValue === "string" ? Buffer.from(chunkValue, "utf8") : Buffer.from(chunkValue);
      bytes += chunk.length; hash.update(chunk); buffer += decoder.decode(chunk, { stream: true });
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, ""); buffer = buffer.slice(newline + 1); validateLine(line);
      }
      if (Buffer.byteLength(buffer, "utf8") > maxLineBytes) throw new ContractValidationError("JSONL_LINE_TOO_LARGE", `Buffered line exceeds ${maxLineBytes} bytes.`);
    }
    buffer += decoder.decode();
  } catch (error) {
    if (error instanceof ContractValidationError) throw error;
    throw new ContractValidationError("JSONL_STREAM_FAILED", "Prediction stream could not be decoded.", error.message);
  }
  if (buffer.length !== 0) throw new ContractValidationError("JSONL_PARTIAL_FINAL_LINE", "JSONL artifact must end with a newline; partial final records fail closed.");
  const sha256 = hash.digest("hex");
  if (artifactManifest.artifact_status === "COMPLETE") {
    const integrity = artifactManifest.integrity;
    if (integrity.record_count !== count || integrity.size_bytes !== bytes || integrity.sha256 !== sha256) throw new ContractValidationError("ARTIFACT_INTEGRITY_MISMATCH", "Stream count, byte size, or SHA-256 differs from the complete artifact manifest.", { count, bytes, sha256 });
  }
  return { ok: true, record_count: count, size_bytes: bytes, sha256 };
}

export async function validateAnalyticsJsonlStream(readable, artifactManifest, { maxLineBytes = 1024 * 1024, maxRecords = 500_000 } = {}) {
  const manifestValidation = validateAnalyticsArtifactManifest(artifactManifest);
  if (!manifestValidation.ok) throw new ContractValidationError("CONTRACT_INVALID", "analytics_artifact contract validation failed.", manifestValidation);
  if (!readable || typeof readable[Symbol.asyncIterator] !== "function") throw new ContractValidationError("STREAM_INVALID", "A readable async byte stream is required.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const hash = crypto.createHash("sha256");
  const ids = new Set();
  let buffer = "";
  let count = 0;
  let bytes = 0;
  let lineNumber = 0;
  const validateLine = (line) => {
    lineNumber += 1;
    if (line.length === 0) throw new ContractValidationError("JSONL_EMPTY_LINE", `Empty line ${lineNumber} is forbidden.`);
    if (Buffer.byteLength(line, "utf8") > maxLineBytes) throw new ContractValidationError("JSONL_LINE_TOO_LARGE", `Line ${lineNumber} exceeds ${maxLineBytes} bytes.`);
    let record;
    try { record = JSON.parse(line); }
    catch (error) { throw new ContractValidationError("JSONL_MALFORMED", `Line ${lineNumber} is invalid JSON.`, error.message); }
    const validation = validateAnalyticsRecord(record);
    if (!validation.ok) throw new ContractValidationError("JSONL_RECORD_INVALID", `Line ${lineNumber} failed validation.`, validation);
    if (record.schema_version !== artifactManifest.record_schema_version) throw new ContractValidationError("ARTIFACT_RECORD_SCHEMA_MISMATCH", `Line ${lineNumber} schema version does not match the artifact manifest.`);
    if (record.record_type !== artifactManifest.record_type) throw new ContractValidationError("ARTIFACT_RECORD_TYPE_MISMATCH", `Line ${lineNumber} has the wrong record type.`);
    if (record.data_mode !== artifactManifest.data_mode) throw new ContractValidationError("ARTIFACT_DATA_MODE_MISMATCH", `Line ${lineNumber} has the wrong data mode.`);
    if (!sameScope(record.dataset_scope, artifactManifest.dataset_scope)) throw new ContractValidationError("ARTIFACT_DATASET_SCOPE_MISMATCH", `Line ${lineNumber} has the wrong dataset scope.`);
    if (ids.has(record.record_id)) throw new ContractValidationError("DUPLICATE_RECORD_ID", `Duplicate record_id '${record.record_id}'.`);
    ids.add(record.record_id);
    count += 1;
    if (count > maxRecords) throw new ContractValidationError("JSONL_RECORD_LIMIT", `Artifact exceeds ${maxRecords} records.`);
  };
  try {
    for await (const chunkValue of readable) {
      const chunk = typeof chunkValue === "string" ? Buffer.from(chunkValue, "utf8") : Buffer.from(chunkValue);
      bytes += chunk.length; hash.update(chunk); buffer += decoder.decode(chunk, { stream: true });
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, ""); buffer = buffer.slice(newline + 1); validateLine(line);
      }
      if (Buffer.byteLength(buffer, "utf8") > maxLineBytes) throw new ContractValidationError("JSONL_LINE_TOO_LARGE", `Buffered line exceeds ${maxLineBytes} bytes.`);
    }
    buffer += decoder.decode();
  } catch (error) {
    if (error instanceof ContractValidationError) throw error;
    throw new ContractValidationError("JSONL_STREAM_FAILED", "Analytics stream could not be decoded.", error.message);
  }
  if (buffer.length !== 0) throw new ContractValidationError("JSONL_PARTIAL_FINAL_LINE", "JSONL artifact must end with a newline.");
  const digest = hash.digest("hex");
  const integrity = artifactManifest.integrity;
  if (integrity.record_count !== count || integrity.size_bytes !== bytes || integrity.sha256 !== digest) throw new ContractValidationError("ARTIFACT_INTEGRITY_MISMATCH", "Stream count, byte size, or SHA-256 differs from the complete artifact manifest.", { count, bytes, sha256: digest });
  return { ok: true, record_count: count, size_bytes: bytes, sha256: digest };
}
