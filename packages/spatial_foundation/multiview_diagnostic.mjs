import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import path from 'node:path';
import { dt02InBounds, dt02Scope, finiteTuple } from './dt02_analysis.mjs';

export const multiviewDiagnosticPath = '/twin/site03-multiview-diagnostic.json';
const maximumBytes = 1024 * 1024;
const token = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/u.test(value);
const label = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 140;
const xyz = value => finiteTuple(value, 3) && dt02InBounds(value) && value[2] >= -1 && value[2] <= 8;
const xy = value => finiteTuple(value, 2) && dt02InBounds(value);
const rows = (value, maximum) => Array.isArray(value) && value.length <= maximum;
const unique = value => new Set(value.map(row => row.id)).size === value.length;

export function loadMultiviewDiagnostic(file, baseline) {
  if (!file || !baseline) return { status: 'UNAVAILABLE' };
  try {
    if (!path.isAbsolute(file)) throw new Error('absolute path required');
    const descriptor = openSync(file, 'r');
    let raw;
    try {
      const stat = fstatSync(descriptor);
      if (!stat.isFile() || stat.size <= 0 || stat.size > maximumBytes) throw new Error('invalid file');
      const bytes = Buffer.alloc(stat.size);
      let read = 0;
      while (read < bytes.length) {
        const count = readSync(descriptor, bytes, read, bytes.length - read);
        if (count === 0) throw new Error('incomplete file');
        read += count;
      }
      if (readSync(descriptor, Buffer.alloc(1), 0, 1)) throw new Error('file changed');
      raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } finally { closeSync(descriptor); }
    if (raw.schemaVersion !== 1 || raw.status !== 'AVAILABLE' || raw.provenance !== 'reconstructed' ||
        raw.baseGeometryRevision !== baseline.geometryRevision || !token(raw.revision) ||
        raw.revision === baseline.geometryRevision || raw.scope?.unit !== 'metre' ||
        Object.entries(dt02Scope).some(([key, value]) => raw.scope[key] !== value) ||
        !rows(raw.objects, 12) || !rows(raw.points, 6000) || !rows(raw.lines, 100) ||
        !raw.objects.every(row => row && token(row.id) && label(row.label) && token(row.type) &&
          ['APPROXIMATE', 'MANUALLY_ANNOTATED', 'RECONSTRUCTED'].includes(row.geometryStatus) && row.analysisQualified === false &&
          (row.coordinates === null || rows(row.coordinates, 40) && row.coordinates.length >= 2 && row.coordinates.every(xy)) &&
          (row.heightMetres === null || Number.isFinite(row.heightMetres) && row.heightMetres >= 0 && row.heightMetres <= 8)) ||
        !raw.points.every(xyz) ||
        !raw.lines.every(row => row && token(row.id) && label(row.label) && label(row.qualification) &&
          rows(row.points, 32) && row.points.length >= 2 && row.points.every(xyz)) ||
        !unique(raw.objects) || !unique(raw.lines) ||
        raw.objects.length + raw.points.length + raw.lines.length === 0) throw new Error('invalid spatial diagnostic');
    const { revision, baseGeometryRevision, points } = raw;
    // Expose only the bounded, renderable preview. Local paths and research metadata remain server-side.
    return { schemaVersion: 1, status: 'AVAILABLE', scope: { ...dt02Scope, unit: 'metre' },
      revision, baseGeometryRevision, provenance: 'reconstructed', points,
      objects: raw.objects.map(({ id, label, type, coordinates, heightMetres, geometryStatus }) =>
        ({ id, label, type, coordinates, heightMetres, geometryStatus, analysisQualified: false })),
      lines: raw.lines.map(({ id, label, points, qualification }) => ({ id, label, points, qualification })),
    };
  } catch { return { status: 'UNAVAILABLE', reason: 'Không xác minh được lớp đối chiếu hình học Site03.' }; }
}
