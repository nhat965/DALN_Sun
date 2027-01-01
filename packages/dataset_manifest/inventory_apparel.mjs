// Only field-minimized, verified garment movements can enter the observation adapter.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { apparelSource as source, checkInventory as check, isDay } from '../contracts/inventory_source.mjs';
import { openInventoryArtifact } from './inventory_reader.mjs';

const sha = path => createHash('sha256').update(readFileSync(new URL(path, import.meta.url))).digest('hex');
const manifest = '0b290fe90646a0dc89d02ba1b86c63fbad01588af548b1f6ac60d294445c2632';
const verified = new WeakSet();
export const isApparelRow = row => verified.has(row);

export function openApparel(root) {
  check(sha('../../configs/research/inventory-apparel-v1.json') === manifest &&
    source.id === 'apparel' && source.license === 'CC-BY-NC-SA-4.0', 'INCOMPATIBLE_INDEX');
  const contract = { schema: source.schema, revision: source.revision, manifest, configuration: source.contract,
    files: Object.fromEntries(source.files.map(f => [f.name, f.sha256])),
    projections: Object.fromEntries(source.files.map(f => [f.projection.name, f.projection.sha256])),
    transformation: sha('../dataset_validation/inventory_apparel.py') };
  return openInventoryArtifact(root, source.id, meta => evidenceChecksum(meta.contract) === evidenceChecksum(contract),
    (db, { summary }) => {
      check(summary.first === source.contract.first && summary.last === source.contract.last &&
        summary.rows === source.files.reduce((n, f) => n + f.rows, 0) && summary.maxRows <= 64 &&
        summary.observedBalances === 0 && summary.confirmedReceipts === 0, 'INVALID_INDEX');
      const select = db.prepare('SELECT * FROM movements WHERE sku=? AND day<=? ORDER BY day,source,line LIMIT 65');
      const catalog = db.prepare('SELECT sku,min(day) AS first,max(day) AS last,count(*) AS entries FROM movements WHERE day<=? AND sku LIKE ? GROUP BY sku ORDER BY last DESC,sku LIMIT ? OFFSET ?');
      const count = db.prepare('SELECT count(DISTINCT sku) AS n FROM movements WHERE day<=? AND sku LIKE ?');
      const allowedDay = date => check(isDay(date) && date >= summary.first && date <= summary.last, 'DATE_OUT_OF_RANGE');
      return {
        summary,
        products(date, pattern = '', page = 1, size = 20) {
          allowedDay(date);
          check(/^[A-F0-9-]{0,16}$/.test(pattern) && Number.isInteger(page) && page >= 1 && page <= 1000 &&
            Number.isInteger(size) && size >= 1 && size <= 50, 'INVALID_QUERY');
          const match = '%' + pattern + '%';
          return { date, page, size, total: count.get(date, match).n,
            items: catalog.all(date, match, size, (page-1)*size) };
        },
        history(sku, date) {
          allowedDay(date);
          check(/^A-[A-F0-9]{14}$/.test(sku), 'INVALID_QUERY');
          const rows = select.all(sku, date);
          check(rows.length, 'PRODUCT_NOT_FOUND');
          check(rows.length <= summary.maxRows, 'INVALID_INDEX');
          for (const row of rows) {
            const file = source.files[row.source];
            const sizes = JSON.parse(row.sizes);
            check(file && row.sku === sku && isDay(row.day) && row.day <= date && row.day >= summary.first &&
              Number.isInteger(row.line) && row.line >= 2 && row.line <= file.rows + 1 &&
              Number.isInteger(row.copies) && row.copies >= 1 && row.copies <= 64 &&
              Array.isArray(sizes) && sizes.length === source.contract.sizes.length &&
              sizes.every(n => Number.isInteger(n) && Math.abs(n) <= 100) &&
              !(Math.min(...sizes) < 0 && Math.max(...sizes) > 0) &&
              (row.source === 1 || Math.min(...sizes) >= 0 && Math.max(...sizes) > 0), 'INVALID_INDEX');
            row.sizes = Object.freeze(sizes);
            verified.add(Object.freeze(row));
          }
          return rows;
        },
      };
    }, 4_000_000);
}
