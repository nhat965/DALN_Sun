import { computeBehavior } from '../spatial_foundation/behavior_metrics.mjs';
import { demoStoreConfiguration } from './store_camera_registration.mjs';
import { readStoreConfiguration } from './store_configuration_api.mjs';
import { buildUnifiedStoreFixture } from './store_fixture.mjs';
import { simulationBehaviorInput } from './simulated_behavior.mjs';

export const behaviorPath = '/behavior/analytics.json';
const knownKeys = new Set(['mode', 'source', 'camera', 'start', 'end', 'cell', 'layout', 'revision', 'zone']);
const respond = (status, body) => ({ status, body });
const invalid = message => respond(400, { status: 'INVALID_INPUT', message });
const unavailable = message => respond(503, { status: 'UNAVAILABLE', message });

function researchInput(view, replay, camera) {
  const { scope, map, timeline } = view;
  return { scope: { mode: 'RESEARCH', classification: 'real', dataMode: 'PREDICTED', datasetId: scope.datasetId,
    sourceRevision: scope.revision, siteId: scope.siteId, floorId: scope.sceneId, cameraId: camera.id, sessionId: scope.sessionId,
    identityScope: 'CAMERA_LOCAL_SESSION_ONLY', coordinateRef: scope.coordinateFrame, unit: 'metre', verticalAxis: 'down',
    layoutRevision: replay.manifestSha256, artifact: replay.predictionsSha256, sourceClock: 'NATIVE_CAMERA_PTS',
    coverageRef: `PUBLISHER_VISIBILITY:${replay.cameras.find(row => row.id === camera.id).calibrationSha256}`,
    timebase: timeline.timebase, ticksPerFrame: 512, maxFrame: camera.frames.length,
    provenance: { geometry: 'real', observations: 'reconstructed', aggregation: 'reconstructed', license: view.source.license } },
  bounds: view.bounds, imageUrl: map.imageUrl, coverage: camera.coveragePolygon,
  zones: map.rooms.map(({ id, label, polygon }) => ({ id, label, polygon })).sort((a, b) => a.id.localeCompare(b.id)),
  frames: camera.frames.map(frame => ({ index: frame.index, processed: true, detections: frame.boxes.length })),
  tracks: view.tracks.filter(track => track.cameraId === camera.id),
  capabilities: { footfall: { status: 'UNAVAILABLE' }, engagement: { status: 'PRESENCE_ONLY' }, queue: { status: 'NOT_APPLICABLE' } } };
}

const isUnsigned = value => /^\d{1,15}$/u.test(value);

export function createBehaviorQuery(dataRoot, view, replay) {
  const fixture = buildUnifiedStoreFixture();
  return rawQuery => {
    if (rawQuery.length > 512) return invalid('Bộ lọc vượt giới hạn.');
    const query = new URLSearchParams(rawQuery);
    const keys = [...query.keys()];
    if (new Set(keys).size !== keys.length || keys.some(key => !knownKeys.has(key))) return invalid('Bộ lọc không được hỗ trợ.');
    const { mode, source, camera, layout, revision, zone, start: low, end: high, cell } = Object.fromEntries(query);
    if ([low, high, revision].some(value => value !== undefined && !isUnsigned(value)) ||
        (cell !== undefined && !['0.5', '1', '2'].includes(cell))) return invalid('Kiểm tra cửa sổ, ô lưới và phiên bản.');
    let input;
    try {
      if (mode === 'RESEARCH' && source === 'citic' && layout === undefined && revision === undefined && ['HallSeg', 'HallWide'].includes(camera)) {
        if (!replay) return unavailable('Chưa xác minh nguồn nghiên cứu CITIC.');
        input = researchInput(view, replay, view.cameras.find(row => row.id === camera));
      } else if (mode === 'SIMULATION' && source === 'r11' && camera === undefined && [undefined, 'fixture', 'saved'].includes(layout)) {
        if (layout !== 'saved' && revision !== undefined) return invalid('Chọn bản lưu khi lọc theo revision.');
        const snapshot = layout === 'saved' ? readStoreConfiguration(dataRoot) : { revision: 0, configuration: demoStoreConfiguration() };
        if (revision !== undefined && snapshot.revision !== Number(revision)) {
          return respond(409, { status: 'REVISION_CHANGED', message: 'Phiên bản bố trí đã thay đổi. Tải lại dữ liệu.' });
        }
        input = simulationBehaviorInput(fixture, snapshot);
        input.capabilities.layout.source = layout === 'saved' ? 'SAVED_SS02_GEOMETRY' : 'BASELINE_FIXTURE_GEOMETRY';
      } else return invalid('Chọn nguồn và camera đúng chế độ.');
      if (zone !== undefined && !input.zones.some(row => row.id === zone)) return invalid('Khu vực ngoài phạm vi mặt bằng.');
      const start = low === undefined ? 0 : Number(low);
      const end = high === undefined ? input.scope.maxFrame : Number(high);
      if (start >= end || end > input.scope.maxFrame) return invalid('Cửa sổ nằm ngoài phạm vi nguồn.');
      const result = computeBehavior(input, { start, end, cellSize: Number(cell ?? (mode === 'RESEARCH' ? .5 : 1)) });
      return respond(200, { ...result, selectedZone: zone ?? null, layoutSelection: mode === 'SIMULATION' ? layout ?? 'fixture' : null });
    } catch {
      return unavailable('Nguồn hoặc bố trí không khả dụng cho phân tích.');
    }
  };
}
