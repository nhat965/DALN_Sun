import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validateAnalyticsArtifactManifest, validateAnalyticsRecord } from '../contracts/index.mjs';
import { pathSegments, seconds } from '../replay2d/core.mjs';
import { authorizedFile, prepareReplay } from '../replay2d/index.mjs';

const RUN = 'p2-04-postcommit-fa09252';
const ANALYTICS = `reports/generated/anonymous-spatial-analytics/${RUN}`;
const OCCUPANCY = 'occupancy-observation';
const CAMERA_IDS = ['C0001055_v4', 'C0001056_v2'];
const TIMEBASE = { numerator: 1, denominator: 15360 };
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const sameScope = (actual, expected) => Object.keys(expected).every(key => actual[key] === expected[key]);

function requireEvidence(condition, label) {
  if (!condition) throw new Error(`Retail dashboard evidence invalid: ${label}`);
}

function acceptedOccupancy(repoRoot, replay, predicted) {
  const bundle = readFileSync(authorizedFile(repoRoot, `${ANALYTICS}/bundle-manifest.json`));
  requireEvidence(sha256(bundle) === replay.source_evidence.p4_bundle_sha256, 'analytics bundle digest');
  const { entries } = JSON.parse(bundle);
  const readEntry = name => {
    const relative = `${ANALYTICS}/${name}`;
    const entry = entries.find(item => item.relative_path === relative);
    const bytes = readFileSync(authorizedFile(repoRoot, relative));
    requireEvidence(entry?.size_bytes === bytes.length && entry.sha256 === sha256(bytes), name);
    return { bytes, digest: entry.sha256 };
  };
  const manifest = JSON.parse(readEntry(`${OCCUPANCY}.manifest.json`).bytes);
  const { bytes, digest } = readEntry(`${OCCUPANCY}.jsonl`);
  requireEvidence(validateAnalyticsArtifactManifest(manifest).ok
    && manifest.record_type === 'OCCUPANCY_OBSERVATION'
    && manifest.data_mode === predicted.mode
    && sameScope(manifest.dataset_scope, predicted.scope)
    && manifest.artifact_status === 'COMPLETE'
    && manifest.availability_status === 'AVAILABLE'
    && manifest.relative_path === `${ANALYTICS}/${OCCUPANCY}.jsonl`
    && manifest.integrity.status === 'VERIFIED'
    && manifest.integrity.size_bytes === bytes.length
    && manifest.integrity.sha256 === digest, 'occupancy manifest');
  const jsonl = bytes.toString('utf8');
  requireEvidence(jsonl.endsWith('\n'), 'occupancy record framing');
  const records = jsonl.slice(0, -1).split('\n').map(line => JSON.parse(line));
  requireEvidence(records.length === manifest.integrity.record_count, 'occupancy record count');
  return { records, reportSha256: readEntry('run-report.json').digest };
}

function occupancyFrames(records, predicted, points) {
  const sensor = 'sensor0';
  const framesByCamera = new Map(CAMERA_IDS.map(camera => [camera, new Map()]));
  const recordsSeen = new Set();
  const sourceRefs = new Set();
  const timelineId = predicted.timeline[0].timeline_id;
  for (const record of records) {
    requireEvidence(validateAnalyticsRecord(record).ok
      && record.record_type === 'OCCUPANCY_OBSERVATION'
      && record.analytics_run_id === RUN
      && record.data_mode === predicted.mode
      && record.provenance.classification === predicted.provenance
      && sameScope(record.dataset_scope, predicted.scope)
      && !recordsSeen.has(record.record_id), 'occupancy record');
    recordsSeen.add(record.record_id);
    const payload = record.payload;
    const { timestamp, source_trajectory_refs: refs } = payload;
    const cameraFrames = framesByCamera.get(payload.camera_id);
    requireEvidence(cameraFrames && payload.sensor_id === sensor && payload.timeline_id === timelineId
      && payload.physical_simultaneity_status === 'UNVERIFIED'
      && timestamp.source === 'PRESENTATION_TIMESTAMP'
      && timestamp.timebase.numerator === TIMEBASE.numerator
      && timestamp.timebase.denominator === TIMEBASE.denominator, 'occupancy camera or timestamp');
    const index = points.get(refs[0])?.frame;
    requireEvidence(index !== undefined && !cameraFrames.has(index), 'occupancy frame key');
    for (const ref of refs) {
      const point = points.get(ref);
      requireEvidence(point && !sourceRefs.has(ref) && point.camera === payload.camera_id
        && point.sensor === sensor && point.frame === index
        && point.timestamp.ticks === timestamp.ticks
        && point.timestamp.timebase.numerator === TIMEBASE.numerator
        && point.timestamp.timebase.denominator === TIMEBASE.denominator, 'occupancy trajectory lineage');
      sourceRefs.add(ref);
    }
    cameraFrames.set(index, {
      index,
      ticks: timestamp.ticks,
      seconds: seconds(timestamp),
      valid: payload.valid_position_observations,
      missing: payload.missing_position_observations,
      terminated: payload.terminated_lifecycle_observations,
    });
  }
  requireEvidence(sourceRefs.size === points.size, 'occupancy trajectory coverage');
  // The replay index is available even when there is no occupancy timestamp for that camera.
  return [...framesByCamera].map(([camera, groups]) => ({ camera, sensor,
    frames: predicted.timeline.map(({ frame: index }) => groups.get(index)
      ?? { index, ticks: null, seconds: null, valid: null, missing: null, terminated: null }),
  }));
}

export function loadRetailOverview(repoRoot) {
  const replay = prepareReplay(repoRoot);
  const predicted = replay.modes.PREDICTED;
  const { site_id: site, session_id: scenario } = predicted.scope;
  requireEvidence(site === 'site03' && scenario === '007_site03_sparse_tracks', 'replay scope');
  const points = new Map(predicted.points.map(point => [point.record_ref, point]));
  const { records, reportSha256 } = acceptedOccupancy(repoRoot, replay, predicted);
  const cameras = occupancyFrames(records, predicted, points);
  const paths = predicted.features.map(feature => {
    const pathPoints = feature.source_refs.map(ref => points.get(ref));
    const camera = pathPoints[0]?.camera;
    requireEvidence(CAMERA_IDS.includes(camera) && pathPoints.every(point => point?.camera === camera
      && point.sensor === 'sensor0' && point.id === feature.id && point.segment === feature.segment), 'path trajectory lineage');
    return { camera, meters: feature.metres, seconds: feature.seconds, coverage: feature.coverage,
      segments: pathSegments(pathPoints).map(segment => segment.map(point => point.position.slice(0, 2))),
    };
  });
  return { site, scenario, cameras, paths,
    availability: {
      zones: predicted.availability.real_zone_membership,
      unique: predicted.availability.unique_person_occupancy,
      simultaneous: predicted.availability.cross_camera_simultaneous_occupancy,
    },
    source: { reportSha256, mode: predicted.mode, classification: predicted.provenance, timebase: { ...TIMEBASE } },
  };
}
