import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const POLICY_PATH = path.join(REPO_ROOT, "configs/sources/physicalai-scene041-1.0.0.json");
export const POLICY_SHA256 = "67075e9e93699b65a4e02bae36d066537e4c3092def38d4cc294481c5216a3d6";
export const MANIFEST_SEMANTIC_SHA256 = "a751aef6b2971f42ffc8a2264fe127c9e6311c3200ac81f5d7ebeeb7fda9721c";
export const MANIFEST_PATH = path.join(REPO_ROOT, "datasets/manifests/physicalai-smartspaces-scene041.json");
export class PhysicalaiError extends Error {
  constructor(code, message, details = null) { super(message); this.name = "PhysicalaiError"; this.code = code; this.details = details; }
}
export const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}
export const stableJson = value => JSON.stringify(canonical(value));
export function deepFreeze(value) {
  if (value && typeof value === "object") { Object.values(value).forEach(deepFreeze); Object.freeze(value); }
  return value;
}
const bytes = fs.readFileSync(POLICY_PATH);
if (sha256(bytes) !== POLICY_SHA256) throw new PhysicalaiError("SOURCE_POLICY_INTEGRITY", "Pinned source policy has changed; a new reviewed policy version is required.");
export const POLICY = deepFreeze(JSON.parse(bytes));
export function requireMetadata(document) {
  if (sha256(stableJson(document)) !== MANIFEST_SEMANTIC_SHA256) {
    throw new PhysicalaiError("PHYSICALAI_METADATA_MISMATCH", "Manifest differs from the immutable scene041 profile (scope, assets, bindings, timeline or semantics).");
  }
  return document;
}
export function requireScope(scope) {
  if (stableJson(scope) !== stableJson(POLICY.scope)) throw new PhysicalaiError("SOURCE_SESSION_MISMATCH", "NVIDIA source/session scope does not match the approved binding.");
}
export function requireCapability(name) {
  if (!Object.hasOwn(POLICY.capabilities, name)) throw new PhysicalaiError("CAPABILITY_UNKNOWN", "Unknown source capability.");
  throw new PhysicalaiError(POLICY.capabilities[name], "World functionality is disabled until compatible units, axes, origin and target correspondence are established.");
}
export function inspectRawBox(xywh, width = 1920, height = 1080) {
  if (!Array.isArray(xywh) || xywh.length !== 4 || ![...xywh, width, height].every(Number.isFinite)) throw new PhysicalaiError("BBOX_NONFINITE_OR_SHAPE", "A finite four-value raw XYWH box is required.");
  const [x,y,w,h] = xywh;
  if (w <= 0 || h <= 0 || width <= 0 || height <= 0) throw new PhysicalaiError("BBOX_DEGENERATE", "Box and image dimensions must be positive.");
  const extents = [x,y,x+w,y+h];
  if (!extents.every(Number.isFinite)) throw new PhysicalaiError("BBOX_EXTENT_NONFINITE", "Arithmetic extents overflowed the finite coordinate domain.");
  let boundaryStatus;
  if (x+w <= 0 || y+h <= 0 || x >= width || y >= height) boundaryStatus = "FULLY_OUTSIDE";
  else if (x < 0 || y < 0 || x+w > width || y+h > height) boundaryStatus = "PARTIALLY_OUTSIDE";
  else if (x === 0 || y === 0 || x+w === width || y+h === height) boundaryStatus = "TOUCHING_BOUNDARY";
  else boundaryStatus = "INSIDE";
  return { xywh: [...xywh], arithmetic_xyxy: extents, coordinate_space: "SOURCE_MONO_ENCODED_PIXELS", endpoint_convention: "UNRESOLVED", boundary_status: boundaryStatus, transform: "RAW_XYWH_PRESERVED_ARITHMETIC_EXTENTS_ONLY" };
}
export function inspectCalibration(cameraId, raw) {
  if (!POLICY.camera_ids.includes(cameraId)) throw new PhysicalaiError("CALIBRATION_CAMERA_INVALID", "Calibration camera is outside the source binding.");
  if (stableJson(Object.keys(raw ?? {}).sort()) !== stableJson(["camera projection matrix","homography matrix","reprojection_error"].sort())) throw new PhysicalaiError("CALIBRATION_REPRESENTATION_INVALID", "Expected only the acquired 2024 projection/homography representation.");
  const P = raw["camera projection matrix"], H = raw["homography matrix"];
  if (![P,H].every((m,i) => Array.isArray(m) && m.length === 3 && m.every(row => Array.isArray(row) && row.length === (i ? 3 : 4) && row.every(Number.isFinite))) || !Number.isFinite(raw.reprojection_error)) throw new PhysicalaiError("CALIBRATION_MATRIX_INVALID", "Matrix dimensions or finite-value checks failed.");
  const determinant = H[0][0]*(H[1][1]*H[2][2]-H[1][2]*H[2][1])-H[0][1]*(H[1][0]*H[2][2]-H[1][2]*H[2][0])+H[0][2]*(H[1][0]*H[2][1]-H[1][1]*H[2][0]);
  if (!Number.isFinite(determinant) || determinant === 0 || H.some((row,r) => row.some((v,c) => Math.abs(v-P[r][[0,1,3][c]]) > 1e-10 + 1e-12*Math.abs(v)))) throw new PhysicalaiError("CALIBRATION_CONSISTENCY_INVALID", "Homography must be nonsingular and equal the projection X/Y/translation columns.");
  const rank = matrix => {
    const a=matrix.map(row=>[...row]);let r=0;
    const tolerance=Math.max(a.length,a[0].length)*Number.EPSILON*Math.max(...a.flat().map(Math.abs));
    for(let c=0;c<a[0].length && r<a.length;c++) {
      let pivot=r;for(let i=r+1;i<a.length;i++) if(Math.abs(a[i][c])>Math.abs(a[pivot][c])) pivot=i;
      if(Math.abs(a[pivot][c])<=tolerance) continue;
      [a[pivot],a[r]]=[a[r],a[pivot]];
      for(let i=r+1;i<a.length;i++){const factor=a[i][c]/a[r][c];for(let j=c;j<a[0].length;j++) a[i][j]-=factor*a[r][j];}r++;
    }return r;
  };
  const projectionRank=rank(P),homographyRank=rank(H);
  if(projectionRank!==3 || homographyRank!==3) throw new PhysicalaiError("CALIBRATION_RANK_INVALID","Numerical matrix rank must be three.");
  return { camera_id: cameraId, projection_matrix: P.map(row => [...row]), homography_matrix: H.map(row => [...row]), projection_rank:projectionRank,homography_rank:homographyRank,publisher_reprojection_error: raw.reprojection_error, error_provenance: "PUBLISHER_METADATA_NOT_INDEPENDENT_ACCURACY", camera_model: "PUBLISHER_PROJECTIVE", world_unit: "unknown", axes: "unknown", origin: "unknown", distortion: "unknown", intrinsic_extrinsic_decomposition: null, world_localization: POLICY.capabilities.world_localization, geometry_association: POLICY.capabilities.geometry_association };
}
