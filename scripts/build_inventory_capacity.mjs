// Stream verified as-of inputs only. The Python writer validates the full
// opening sequence against the frozen weekly study before publishing.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { defaultStudy, openInventory, isSourceRow } from '../packages/dataset_manifest/inventory_reader.mjs';
import { capacityContract, capacityProtocol as p, checkCapacityFrame } from '../packages/dataset_manifest/inventory_capacity.mjs';
import { shiftDay } from '../packages/contracts/inventory_source.mjs';
import { replayProduct } from '../packages/retail_dashboard/inventory_store.mjs';
import { inventoryPredictions } from '../packages/retail_dashboard/inventory_predictions.mjs';
import { weeklyOpeningIssue, weeklyLedgerInputs } from '../packages/retail_dashboard/inventory_weekly_ledger.mjs';

const reader=openInventory(p.dataset), predictions=inventoryPredictions(defaultStudy());
function project(contract,record,state,frame) {
  const {date}=frame;
  const id={sku:record.sku,snapshot:state.checksum};
  assert.equal(state.channelId,p.channel);
  assert.equal(state.businessDate,date);
  assert.equal(state.knownAt,date);
  const issue=weeklyOpeningIssue(state);
  if (issue) return {...id,issue};
  let source;
  try { source=weeklyLedgerInputs(reader,state,predictions); }
  catch(e) { if(e.code==='NO_SALES_HISTORY') return {...id,issue:'noHistory'}; throw e; }
  const f=source.forecast;
  if(!f) return {...id,issue:'noForecast'};
  frame.model??=f.model;
  assert.equal(f.index,contract.forecast);
  assert.equal(f.version,contract.forecastVersion);
  assert.equal(f.cutoff,frame.cutoff);
  assert.equal(f.model,frame.model);
  assert.equal(source.revision,contract.revision);
  const {lines}=reader.series(record,source.first,date);
  const history=lines.map((r,i)=>{
    assert(isSourceRow(r,p.dataset) && r.sku===record.sku && r.channel===p.channel && r.store===p.store &&
      r.day===shiftDay(source.first,7*i) && r.day<=date && Number.isFinite(r.units));
    return r.units*10;
  });
  assert.equal(history.reduce((a,b)=>a+b,0),source.trailing*10);
  return {...id,book:source.book,sameBook:source.sameBookWithSales,history,
    point:Math.ceil(f.point*10),q50:Math.ceil(f.q50*10),q90:Math.ceil(f.q90*10)};
}

try {
  const contract=capacityContract(reader);
  console.log(JSON.stringify(contract));
  if(process.argv[2]==='build') {
    const start=performance.now(), cpu=process.cpuUsage();
    const first=contract.dates[0], last=contract.dates.at(-1);
    const records=reader.catalog(p.store,first);
    // This release is a fixed panel. Never backfill an article from a later catalog.
    assert.equal(records.length,contract.products);
    assert.equal(contract.dates.length,39);
    assert(records.length<=3000 && records.every(r=>r.first<=first));
    const frames=new Map(contract.dates.map((date,i)=>[
      date,{date,cutoff:p.foldStart[Math.floor(i/p.weeksPerFold)],model:null,rows:[]},
    ]));
    // Advance the shared state once per SKU, including intervening weeks.
    // Each projected input is sealed at its own close before stepping again.
    let visits=0;
    const memory=[];
    for(const [i,record] of records.entries()) {
      for(const {state} of replayProduct(reader,record,first,last)) {
        visits++;
        const frame=frames.get(state.businessDate);
        if(frame) frame.rows.push(project(contract,record,state,frame));
      }
      if(i%32===0) memory.push(process.memoryUsage.rss());
    }
    for (const [date,frame] of frames) {
      checkCapacityFrame(contract,frame,date);
      assert(reader.unchanged());
      const raw=Buffer.from(JSON.stringify(frame));
      const hash=createHash('sha256').update(raw).digest('hex');
      const payload=deflateRawSync(raw,{level:4});
      assert(raw.length<=2_000_000 && payload.length<=1_000_000);
      if(!process.stdout.write(date+' '+hash+' '+payload.toString('base64')+'\n')) await once(process.stdout,'drain');
    }
    const used=process.cpuUsage(cpu);
    console.error(JSON.stringify({schema:'inventory.capacity-build.1',visits,products:records.length,
      closes:frames.size,wallSeconds:(performance.now()-start)/1000,cpuSeconds:(used.user+used.system)/1e6,
      peakRss:process.resourceUsage().maxRSS*1024,rssSamples:memory.length,
      meanRss:Math.round(memory.reduce((s,n)=>s+n,0)/memory.length)}));
  } else assert.equal(process.argv[2],'contract');
} finally { predictions.close(); reader.close(); }
