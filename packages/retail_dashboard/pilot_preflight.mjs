import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { isPathContained, validateRelativeAssetPath } from '../dataset_validation/secure_path.mjs';
import { inspectPilotHandoff } from './pilot_readiness.mjs';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const schema = JSON.parse(readFileSync(new URL('../../schemas/pilot-handoff-metadata-1.0.0.schema.json', import.meta.url)));
const ajv = new Ajv2020({ strict: true, ownProperties: true });
const validManifest = ajv.compile(schema);
const validApproval = ajv.compile({ $ref: schema.$id + '#/$defs/ownerApproval' });
const gates = {
  pos: 'POS_HANDOFF_MISSING', inventory: 'INVENTORY_HANDOFF_MISSING',
  owner: 'OWNER_APPROVAL_REQUIRED', deidentification: 'DEIDENTIFICATION_UNREVIEWED',
  businessIdMapping: 'MAPPING_MISSING', clockEvidence: 'BUSINESS_CLOCK_UNVERIFIED',
  zoneAuthorization: 'ZONE_UNAUTHORIZED', independentEvidence: 'INDEPENDENT_EVIDENCE_MISSING',
};

function result(blockers, gaps) {
  return {
    schemaVersion: 1, status: blockers.length || gaps.length ? 'BLOCKED' : 'EVIDENCE_REVIEW_REQUIRED',
    blockers, gaps, evaluated: 'METADATA_COMPATIBILITY_ONLY', materialized: false,
    physicalSynchronization: 'UNVERIFIED', physicalAccuracy: 'NOT_EVALUATED',
    releaseState: 'BLOCKED_PREFLIGHT', realDataReplay: 'NOT_RUN',
    groundTruthRelease: 'BLOCKED', businessImpactRelease: 'CANDIDATE_OR_BLOCKED',
  };
}

// Lexical containment only. A later authorized intake must check real paths and links.
function externalRoot(root) {
  if (typeof root !== 'string' || root.length > 2048 || !path.isAbsolute(root) ||
      /[\u0000-\u001f<>|"*?]/u.test(root)) return false;
  const prefix = path.parse(root).root;
  if (process.platform === 'win32' ? !/^[a-z]:\\$/iu.test(prefix) : root.includes('\\')) return false;
  try {
    const relative = validateRelativeAssetPath(root.slice(prefix.length));
    return path.join(prefix, relative) === root &&
      !isPathContained(repository, root) && !isPathContained(root, repository);
  } catch {
    return false;
  }
}

function utc(value) {
  if (typeof value !== 'string' || value.length > 24 || !Number.isFinite(Date.parse(value))) return NaN;
  const time = new Date(value);
  const canonical = time.toISOString();
  return value === canonical || value === canonical.replace('.000Z', 'Z') ? time.getTime() : NaN;
}

// Canonical UTF-8 JSON. Object keys are sorted and array order is significant.
function digest(manifest) {
  const json = JSON.stringify(manifest, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return createHash('sha256').update(json).digest('hex');
}

/**
 * Accept only JSON metadata. The trusted caller supplies the root, owner approval
 * and evaluation time separately. No environment discovery, asset reads or replay.
 */
export function inspectPilotPreflight(manifest, review) {
  const { root, approval, asOf } = review ?? {};
  if (!externalRoot(root) || !manifest) return result(Object.values(gates), ['EXTERNAL_HANDOFF_REQUIRED']);
  if (!validManifest(manifest)) {
    const error = validManifest.errors[0];
    const field = error.instancePath.split('/')[1] ?? error.params.missingProperty;
    const blockers = [gates.owner];
    if (Object.hasOwn(gates, field) && field !== 'owner') blockers.push(gates[field]);
    return result(blockers, ['INVALID_METADATA']);
  }

  const { scope, layout, cameras, independentEvidence, zoneAuthorization, businessIdMapping } = manifest;
  const gaps = [...inspectPilotHandoff(manifest).gaps];
  const blockers = new Set();
  const approved = validApproval(approval);
  if (!approved || approval.approvedRoot !== root ||
      approval.authorizedUseEvidenceId !== manifest.authorizedUseEvidenceId ||
      !(utc(approval.validFrom) <= utc(asOf) && utc(asOf) < utc(approval.retainUntil))) {
    blockers.add(gates.owner);
  }
  if (!approved || approval.manifestSha256 !== digest(manifest)) {
    gaps.push('CHECKSUM_MANIFEST_UNVERIFIED');
    blockers.add(gates.owner);
  }
  if (!approved || approval.privacyDocumentSha256 !== manifest.deidentification.receiptSha256) {
    blockers.add(gates.deidentification);
  }

  const matches = asset => ['organizationId', 'storeId', 'floorId', 'layoutVersion', 'geometryVersion',
    'coordinateRef', 'clockId'].every(key => asset[key] === scope[key]);
  const assets = [layout, ...cameras.flatMap(camera => [camera, camera.calibration])];
  if (!assets.every(matches)) gaps.push('GEOMETRY_OR_SCOPE_MISMATCH');
  for (const key of ['pos', 'inventory', 'clockEvidence', 'businessIdMapping', 'zoneAuthorization',
    'placements', 'coverageEvidence', 'independentEvidence']) {
    const asset = manifest[key];
    if (!matches(asset) || asset.windowStart !== scope.windowStart || asset.windowEnd !== scope.windowEnd) {
      if (Object.hasOwn(gates, key)) blockers.add(gates[key]);
      else gaps.push('WINDOW_OR_SCOPE_MISMATCH');
    }
    if (asset !== independentEvidence) assets.push(asset);
  }
  const authorized = new Set(zoneAuthorization.zoneIds);
  if (zoneAuthorization.zoneRevision !== layout.zoneRevision ||
      businessIdMapping.zoneRevision !== layout.zoneRevision ||
      businessIdMapping.zoneIds.some(zone => !authorized.has(zone))) blockers.add(gates.zoneAuthorization);
  const reusedProof = independentEvidence.sha256 === manifest.deidentification.receiptSha256 ||
    independentEvidence.evidenceId === manifest.authorizedUseEvidenceId ||
    (approved && independentEvidence.sha256 === approval.permissionDocumentSha256);
  if (reusedProof || assets.some(asset => asset.sha256 === independentEvidence.sha256 ||
      asset.evidenceId === independentEvidence.evidenceId)) blockers.add(gates.independentEvidence);
  return result([...blockers], [...new Set(gaps)]);
}
