// An optional projection of already verified Test-shop closes. There are no
// labels, next sales or proposed orders in this artifact.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check, shiftDay } from '../contracts/inventory_source.mjs';
import { openInventoryArtifact } from './inventory_reader.mjs';
import { weeklyLedgerVersion } from '../retail_dashboard/inventory_weekly_ledger.mjs';

const config = '../../configs/research/';
const text = f => readFileSync(new URL(f,import.meta.url),'utf8').replaceAll('\r\n','\n');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceConfig = config+'inventory-weekly-ledger-v1.json';
const experiment = config+'inventory-weekly-capacity-v1.json';
export const capacityProtocol = freezeEvidence(JSON.parse(text(experiment)));
export const weeklySource = freezeEvidence(JSON.parse(text(sourceConfig)));
const p=capacityProtocol, source=weeklySource;
const calendar = p.foldStart.flatMap(first => Array.from({length:p.weeksPerFold},(_,i)=>shiftDay(first,i*7)));
export const capacityDates = Object.freeze(calendar);
const digest = s => typeof s==='string' && /^[0-9a-f]{64}$/.test(s);
const quantity = n => Number.isInteger(n) && n>=0 && n<=1_000_000;
const indexFiles = ['./inventory_capacity.mjs','./inventory_reader.mjs','../../scripts/build_inventory_capacity.mjs',
  '../dataset_validation/inventory_capacity_index.py','../contracts/inventory_source.mjs',
  '../contracts/inventory_observation.mjs','../contracts/evidence_state.mjs',
  ...['inventory_store','inventory_ledger','evidence_state_reducer','inventory_weekly_ledger','inventory_predictions']
    .map(name=>'../retail_dashboard/'+name+'.mjs')];
let indexContract;

export function capacityContract(reader) {
  check(reader.dataset===source.dataset && reader.sha256===source.index && reader.cadence===7 &&
    reader.stores.length===1 && reader.stores[0].store===p.store && reader.unchanged(),'INCOMPATIBLE_INDEX');
  if (indexContract) return indexContract;
  check(sha(text(sourceConfig))===p.sourceProtocolSha256 && p.sourceEngine===weeklyLedgerVersion &&
    p.dataset===source.dataset && p.store===source.store && p.channel==='-' &&
    p.historyWeeks===13 && p.horizonWeeks===1 && p.weeksPerFold===source.originsPerFold &&
    calendar.length===39 && p.foldStart.join()===source.foldStart.join(),'INCOMPATIBLE_INDEX');
  const builder = evidenceChecksum(Object.fromEntries(indexFiles.map(file=>[file,sha(text(file))])));
  indexContract=freezeEvidence({schema:'inventory.capacity-frame.1',dataset:p.dataset,revision:source.revision,
    source:source.index,forecast:source.forecastIndex,forecastVersion:source.forecastVersion,engine:p.sourceEngine,
    builder,protocol:sha(text(experiment)),dates:calendar,products:reader.summary.products,
    format:'deflate-raw',scale:10,history:p.historyWeeks,
    expected:{catalogOrigins:p.expected.catalogOrigins,eligible:p.expected.eligible,openingDigest:p.expected.openingDigest}});
  return indexContract;
}

export function checkCapacityFrame(contract,frame,date) {
  const i=contract.dates.indexOf(date);
  check(i>=0 && frame.date===date && frame.cutoff===p.foldStart[Math.floor(i/p.weeksPerFold)] &&
    frame.cutoff<=date && digest(frame.model) && Array.isArray(frame.rows) && frame.rows.length===contract.products,
  'INVALID_INDEX');
  let previous='';
  for (const r of frame.rows) {
    check(typeof r.sku==='string' && /^[A-Za-z0-9_-]{1,48}$/.test(r.sku) && r.sku>previous &&
      digest(r.snapshot),'INVALID_INDEX');
    previous=r.sku;
    if (r.issue) {
      check(['missing','negative','conflict','limit','unverified','noHistory','noForecast'].includes(r.issue) &&
        Object.keys(r).length===3,'INVALID_INDEX');
      continue;
    }
    check(Object.keys(r).length===8 && quantity(r.book) && r.book<=100_000 && typeof r.sameBook==='boolean' &&
      quantity(r.point) && quantity(r.q50) && quantity(r.q90) && r.q50<=r.q90 &&
      Array.isArray(r.history) && r.history.length===contract.history && r.history.every(quantity),'INVALID_INDEX');
  }
}

export function openCapacityIndex(root,reader) {
  const contract=capacityContract(reader);
  return openInventoryArtifact(root,'capacity-test-shop',
    m=>evidenceChecksum(m.contract)===evidenceChecksum(contract),db=>{
      const lookup=db.prepare('SELECT payload, digest FROM frames WHERE day=?');
      return { source:contract.source, at(date) {
        check(contract.dates.includes(date),'DATE_OUT_OF_RANGE');
        const row=lookup.get(date);
        check(row && row.payload.length<=1_000_000 && digest(row.digest),'INVALID_INDEX');
        const raw=inflateRawSync(row.payload,{maxOutputLength:2_000_000});
        check(sha(raw)===row.digest,'INVALID_INDEX');
        const frame=JSON.parse(raw.toString('utf8'));
        checkCapacityFrame(contract,frame,date);
        return freezeEvidence({...frame,checksum:row.digest});
      } };
    },48_000_000);
}
