// A public photograph is image-local evidence only. Never derive a store, a SKU or an availability flag.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { openInventoryArtifact } from '../dataset_manifest/inventory_reader.mjs';
import { checkInventory as check } from '../contracts/inventory_source.mjs';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { bindingVersion } from '../contracts/spatial_inventory.mjs';

const read = file => readFileSync(new URL(file, import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const source = read('../../configs/research/inventory-agrishelf-v1.json');
const selection = read('../../configs/research/inventory-agrishelf-examples-v1.json');
const manifest = JSON.parse(source);
const review = JSON.parse(selection);
const contract = { schema: review.schema, manifest: sha(source), selection: sha(selection), revision: manifest.revision,
  source: manifest.file.sha256, transformation: sha(read('../dataset_validation/inventory_shelf.py')),
  decoder: 'Pillow 13.0.0', configuration: { side: 128, order: 'xy', origin: 'top-left', binding: 'UNBOUND' } };
const allowed = new Map(review.examples.map(r => [r.id, r]));
const valid = v => check(v, 'INVALID_QUERY');

function openShelf(root) {
  check(contract.selection === '4e0a907e16e1e85b0a0dcd1e07888c6dc2dac30bcd6c1c6dbf9053d244de55e8' &&
    review.manifest === contract.manifest && manifest.license === 'CC-BY-4.0' && allowed.size === 14);
  return openInventoryArtifact(root, 'agrishelf', m => evidenceChecksum(m.contract) === evidenceChecksum(contract),
    (db, { summary: s }) => {
      check(s.reviewed === allowed.size && s.groups.length === allowed.size &&
        s.groups.reduce((n, row) => n+row.pairs, 0) === s.validPairs &&
        s.groups.reduce((n, row) => n+row.points, 0) === s.points &&
        Object.values(s.excluded).reduce((n, v) => n+v, s.validPairs) === s.members.text &&
        s.uniqueRgb === s.conflictingRgb+s.uncontestedRgb && s.labeledAlsoUnlabeled <= s.validPairs);
      const cases = review.examples.map(({ id, category, source }) => {
        const rows = s.groups.filter(r => r.category === category && r.source === source);
        check(rows.length === 1);
        return { id, category, source, pairs: rows[0].pairs, median: rows[0].median };
      });
      const catalog = { cases, labels: s.members.text, validPairs: s.validPairs, excluded: s.excluded,
        points: s.points, overlap: s.labeledAlsoUnlabeled, uncontested: s.uncontestedRgb,
        conflicting: s.conflictingRgb, source: manifest.source, license: manifest.license };
      const fetch = db.prepare('SELECT rgb, points FROM examples WHERE id=?');
      return { catalog, annotation(id) {
        const example = allowed.get(id);
        const row = fetch.get(id);
        check(example && row?.rgb.byteLength === 128*128*3 && sha(row.rgb) === example.rgbSha256 &&
          sha(row.points) === example.pointsSha256, 'INVALID_INDEX');
        const points = JSON.parse(row.points);
        check(points.length > 0 && points.length <= 128 && points.every(p => Array.isArray(p) && p.length === 2 &&
          p.every(n => Number.isInteger(n) && n >= 0 && n < 128)));
        return { id, category: example.category, source: example.source, frame: example.stem,
          rgb: Buffer.from(row.rgb).toString('base64'), points, width: 128, height: 128, frameOfReference: 'IMAGE_XY',
          frameSha256: example.frameSha256, labelSha256: example.textSha256, archiveSha256: manifest.file.sha256 };
      } };
    }, 4_194_304);
}

export function shelfReader(root) {
  let reader;
  return { query(route, raw) {
    valid(typeof raw === 'string' && raw.length < 256);
    const detail = route === 'shelf-annotation';
    const q = Object.create(null);
    for (const [key, value] of new URLSearchParams(raw)) {
      valid((key === 'dataset' || key === 'index' || detail && key === 'sample') && !Object.hasOwn(q, key));
      q[key] = value;
    }
    valid(q.dataset === 'agrishelf' && (!detail || allowed.has(q.sample)) &&
      (q.index === undefined || /^[a-f0-9]{64}$/.test(q.index)));
    if (reader && !reader.unchanged()) { reader.close(); reader = null; }
    reader ??= openShelf(root);
    check(!q.index || q.index === reader.sha256, 'STALE_SELECTION');
    return { dataset: manifest.id, revision: manifest.revision, model: contract.schema, index: reader.sha256,
      evidence: 'PUBLIC_RESEARCH_DATA', release: 'RESEARCH_ONLY', binding: { version: bindingVersion,
        status: 'UNBOUND', reason: 'NO_SAME_STORE_AUTHORITY', placements: [], physicalValidation: 'NOT_EVALUATED' },
      data: detail ? reader.annotation(q.sample) : reader.catalog };
  }, close() { reader?.close(); reader = null; } };
}
