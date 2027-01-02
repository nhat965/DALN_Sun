// Fixed input records for the R12 research exercise. Dates after closing are authored simulation only.
import { readFileSync } from 'node:fs';
import { evidenceChecksum as hash, freezeEvidence } from '../contracts/evidence_state.mjs';
import { fixtureInventoryObservation, inventoryScope, shiftDay } from '../contracts/inventory_observation.mjs';
import { simulationInspection } from '../contracts/shelf_observation.mjs';
import { check } from '../shopmap/geometry.mjs';
import { buildEvidenceStore, buildSyntheticObservations, syntheticSource } from './evidence_state_simulation.mjs';
import { spatialRegistry } from './spatial_registration.mjs';

const fixture=JSON.parse(readFileSync(new URL('../../configs/research/spatial-scenario-v1.json',import.meta.url),'utf8'));
const checksum='ac17b14fdd12f74144673540264394f7134ce3494bf552ec7e25c865870e8441';
const day=i=>shiftDay(fixture.start,i);
const inRange=(r,index)=>r.from<=index && (r.to===null || index<r.to);
const imported=new WeakSet();
let prepared;

export const isScenarioProduct=value=>imported.has(value);
export function scenarioData(){
  return prepared ??= prepareScenario();
}

async function prepareScenario(){
  const registry=await spatialRegistry();
  const {authority:a,geometry} = registry;
  check(hash(fixture)===checksum && fixture.registryChecksum===a.manifestChecksum &&
    fixture.start===syntheticSource.epoch.slice(0,10) && fixture.clock==='SYNTHETIC_BUSINESS_DAY' &&
    ['sourceRevision','storeId','datasetId','sessionId','sourceAuthority'].every(k=>fixture[k]===a[k]) &&
    fixture.provenance==='synthetic' && fixture.releaseState==='SIMULATION_ONLY','SCENARIO_PIN');
  const {shelves,status,...base}=a;
  const dates=Array.from({length:fixture.days},(_,i)=>day(i));
  const store=buildEvidenceStore();
  const cameraClose=buildSyntheticObservations({},store).find(row=>row.sourceType==='CAMERA');
  check(cameraClose?.tick===syntheticSource.endSeconds && cameraClose.storeId===a.storeId &&
    cameraClose.payload.value==='OUT_OF_STOCK' && cameraClose.geometryVersion===a.geometryVersion,'CLOSING_FRAME');
  const products=store.command.products.map(({sku,name,endingStock,unitsSold})=>{
    const partition=inventoryScope({datasetId:a.datasetId,storeId:a.storeId,productId:sku});
    const balances=fixture.balances[sku];
    check(balances?.length===dates.length && balances[0]===endingStock,'SCENARIO_CLOSING_BALANCE');
    const entries=fixture.placements.filter(r=>r.sku===sku);
    const mappings=entries.map((r,index)=>{
      const shelf=shelves.find(s=>s.shelfId===r.shelfId);
      check(shelf && dates[r.from] && (r.to===null || dates[r.to] && r.to>r.from) &&
        dates[r.published] && (r.from!==0 || shelf.sku===sku),'SCENARIO_PLACEMENT');
      return {...base,productId:sku,placementId:r.id,shelfId:r.shelfId,zoneId:shelf.zoneId,
        compartmentId:'display',geometryVersion:r.geometryVersion??a.geometryVersion,
        effectiveFrom:day(r.from),effectiveTo:r.to===null?null:day(r.to),availableAt:day(r.published),
        sourceReferences:[checksum,'placement-'+sku+'-'+index],evidenceStatus:'SYNTHETIC_GEOMETRY',confidence:null};
    });
    const checks=[];
    for(const [index,record] of fixture.checks.entries()){
      const {id,day:i,status,source,visibleCount=null,availableDay}=record;
      const match=entries.flatMap((r,j)=>r.id===id && inRange(r,i)?[mappings[j]]:[]);
      if(!match.length) continue;
      check(match.length===1 && dates[i] && dates[availableDay] && i<=availableDay,'SCENARIO_CHECK');
      const p=match[0], camera=geometry.cameras.find(c=>c.cameraId===source);
      const target=camera?.targets.find(t=>t.shelfId===p.shelfId)?.face;
      check(source==='manual' || target?.projection==='VISIBLE_CANDIDATE','INSPECTION_OUT_OF_VIEW');
      if(i===0) check(source===cameraClose.sourceId && cameraClose.payload.sku===sku &&
        cameraClose.calibrationVersion===camera.calibrationRef && p.zoneId===cameraClose.payload.zoneId &&
        cameraClose.payload.statePath==='shelf.'+p.shelfId+'.stockStatus','CLOSING_SCOPE');
      const [u,v]=target?.pixel??[];
      // Explicit synthetic inspection window about the projected face center, not a detected bounding box.
      const region=target?[Math.max(0,u-12),Math.max(0,v-8),Math.min(800,u+12),Math.min(600,v+8)]:null;
      const inspection=simulationInspection(p,{sourceId:source,cameraId:camera?.cameraId??null,day:day(i),
        availableAt:day(availableDay),status,visibleCount,region,reference:'r12-check-'+index});
      const value=status==='AVAILABLE_OBSERVED'?1:status==='EMPTY_OBSERVED'?0:null;
      const observation=value===null?null:fixtureInventoryObservation(partition,{kind:'ShelfAvailability',
        quantity:value,quantityUnit:'flag',businessDate:day(i),availableAt:day(availableDay),
        shelfId:p.shelfId,sourceId:source,line:index+1,flags:['SYNTHETIC_INSPECTION']});
      checks.push({scope:p,inspection,observation});
    }
    const {openingUnits,receivedUnits}=store.fixture.commerce.inventory.find(r=>r.sku===sku);
    const sales=store.fixture.commerce.receipts.flatMap((receipt,i)=>receipt.items.filter(r=>r.sku===sku)
      .map(item=>({line:i+1,quantity:item.quantity})));
    check(sales.reduce((s,r)=>s+r.quantity,0)===unitsSold && openingUnits+receivedUnits-unitsSold===endingStock,
      'CLOSING_CONSERVATION');
    const rows=dates.map((businessDate,i)=>{
      const record=(kind,quantity,sourceId,line)=>fixtureInventoryObservation(partition,
        {kind,quantity,sourceId,businessDate,line});
      const result=balances[i]===null?[]:[record('InventorySnapshot',balances[i],i?'daily-scenario':'r12-close',i+1)];
      if(i===0){
        result.push(record('StockReceipt',receivedUnits,'r12-received',1));
        for(const sale of sales) result.push(record('Sales',sale.quantity,'r12-receipts',sale.line));
      }
      for(const other of fixture.inventoryDisagreements.filter(r=>r.sku===sku && r.day===i))
        result.push(record('InventorySnapshot',other.onHand,other.source,i+1));
      return result;
    });
    const product={sku,name,rows,partition,mappings,checks};
    imported.add(product);
    return product;
  });
  check(products.reduce((s,p)=>s+p.checks.length,0)===fixture.checks.length &&
    products.reduce((s,p)=>s+p.mappings.length,0)===fixture.placements.length,'SCENARIO_ACCOUNTING');
  const outages=fixture.unavailable.map(({day:i,cameraId})=>{
    check(dates[i] && geometry.cameras.some(c=>c.cameraId===cameraId),'CAMERA_OUTAGE');
    return {businessDate:dates[i],cameraId};
  });
  return freezeEvidence({registry,products,dates,outages,checksum});
}
