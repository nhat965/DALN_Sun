// Actual loopback HTTP. No training, browser or external index needed for the default run.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {startModernFrontend,stopModernFrontendServer} from '../frontend/spatial-start.mjs';
import {verifyBuild} from '../frontend/spatial-build.mjs';
import {spatialBase} from '../packages/retail_dashboard/spatial_api.mjs';
import {bindAtSnapshot,spatialLedger} from '../packages/retail_dashboard/spatial_binding.mjs';
import {scenarioData} from '../packages/retail_dashboard/spatial_fixture.mjs';
import {indexedReplay,projectSpatialReplay} from '../packages/retail_dashboard/spatial_replay.mjs';
import {buildSpatialBundle} from '../packages/retail_dashboard/spatial_decision.mjs';
import {evidenceChecksum} from '../packages/contracts/evidence_state.mjs';
import {clock,distribution,host,save} from './spatial_metrics.mjs';

async function states(study){
  const samples={ledgerAndInput:[],bindingAndConflict:[],decisionAlertWork:[],replayFromStart:[],indexedReplay:[]};
  const time=async(key,fn)=>{
    const start=performance.now(),value=await fn();
    samples[key].push(performance.now()-start);
    return value;
  };
  const run=clock();
  for(let pass=0;pass<4;pass++){
    const sessions=study.products.map(spatialLedger);
    for(let day=0;day<study.dates.length;day++)for(const step of sessions){
      const {state,input}=await time('ledgerAndInput',()=>step(day));
      const {assessments}=await time('bindingAndConflict',()=>bindAtSnapshot(state,input));
      for(const a of assessments)await time('decisionAlertWork',()=>buildSpatialBundle(a));
    }
  }
  for(let i=0;i<32;i++){
    const day=i%study.dates.length;
    const rebuilt=await time('replayFromStart',()=>projectSpatialReplay(day));
    const cached=await time('indexedReplay',()=>indexedReplay(day));
    assert.equal(rebuilt.checksum,cached.checksum);
  }
  return {runtime:run(),units:'ms per product-day, per placement assessment or per whole replay to varying day',
    samples:Object.fromEntries(Object.entries(samples).map(([k,values])=>[k,distribution(values)]))};
}

export async function benchmark({external=false}={}){
  const build=verifyBuild();
  const machine=host();
  const elapsed=clock();
  const app=await startModernFrontend({args:['--public-inventory'],env:{...process.env,SMARTSTORE_FRONTEND_PORT:'0'}});
  const bootMs=elapsed().wallMs;
  const routes={};
  const seen=new Map();
  let bytes=0,requests=0;
  async function request(route){
    const begin=performance.now();
    const res=await fetch(new URL(spatialBase+route,app.url),{signal:AbortSignal.timeout(15000),redirect:'error'});
    const data=await res.arrayBuffer();
    assert.equal(res.status,200,route);
    const obj=JSON.parse(new TextDecoder().decode(data));
    const ms=performance.now()-begin;
    const {checksum,...body}=obj;
    assert.equal(obj.releaseState,'RESEARCH_ONLY');
    assert.equal(obj.physicalValidation,'NOT_EVALUATED');
    assert.equal(evidenceChecksum(body),checksum,route);
    if(seen.has(route))assert.equal(checksum,seen.get(route),route);
    else seen.set(route,checksum);
    assert.ok(data.byteLength<=524288);
    bytes+=data.byteLength;
    requests++;
    return {ms,bytes:data.byteLength,obj};
  }
  async function measure(label,path,n=100){
    const first=await request(path(0)),samples=[],sizes=[];
    const run=clock();
    for(let i=1;i<=n;i++){
      const value=await request(path(i));
      samples.push(value.ms);
      sizes.push(value.bytes);
    }
    const runtime=run(),ms=distribution(samples);
    routes[label]={firstMs:first.ms,ms,bytes:distribution(sizes),runtime,
      requestsPerWallSecond:1000*n/runtime.wallMs,measuredP95Under200:ms.p95===null?null:ms.p95<200};
    return first.obj;
  }
  try{
    const ready=await measure('readiness',()=> 'readiness.json',20);
    const {days,capabilities}=ready.data;
    const geo=await measure('r12Geometry',()=> 'geometry.json?source=r12');
    assert.equal(geo.storeId,ready.storeId);
    const date=i=>i%days;
    await measure('historicalInventory',i=>'inventory.json?day='+date(i));
    await measure('replay',i=>'replay.json?day='+date(i));
    await measure('conflicts',i=>'conflicts.json?day='+date(i)+'&offset=0&limit=4');
    await measure('evidence',i=>'evidence.json?day='+date(i)+'&sku=VN-GAO-01');
    await measure('registration',i=>'cameras.json?camera='+geo.data.cameras[i%geo.data.cameras.length].cameraId);
    await measure('simulation',i=>'simulation.json?day=1&scenario=S'+(i%10),30);
    await measure('pilot',()=> 'pilot.json',20);
    await measure('site03Report',()=> 'reconstruction.json',30);
    await measure('displayReview',()=> 'display.json',30);
    const endcap=await measure('handheld',()=> 'motion.json?clip=endcap',30);
    await measure('localPanels',()=> 'panels.json?clip=endcap&version='+endcap.geometryVersion,30);
    const floor=await measure('floorReport',()=> 'floor.json',30);
    if(external){
      assert.ok(capabilities.site03&&capabilities.shelf&&capabilities.counts);
      await measure('site03Geometry',()=> 'geometry.json?source=site03',30);
      await measure('floorGeometry',()=> 'geometry.json?source=conditional&version='+floor.geometryVersion,30);
      await measure('agrishelfAnnotations',i=>'annotation.json?sample='+(i%2?'tray-apple':'phone-apple'),100);
    }
    const study=await scenarioData();
    const internal=await states(study);
    return {schemaVersion:'spatial.performance.http.1',releaseState:'RESEARCH_ONLY',physicalValidation:'NOT_EVALUATED',
      method:'Sequential loopback through response body parse. First call per route then warm requests. OS cache intact. Includes checksum validation only in wall throughput. Node CPU and peak RSS cover client and server. No GPU work.',
      evidence:'R12 SIMULATION_ONLY, Site03 MAP_ONLY, AgriShelf UNBOUND',external,build,host:machine,bootMs,
      registry:ready.data.registry,scenario:ready.data.scenario,total:elapsed(),internal,routes,requests,bytes,
      distinctQueries:seen.size,queryResults:evidenceChecksum([...seen])};
  }finally{await stopModernFrontendServer(app.server);}
}
if(import.meta.main){
  const args=process.argv.slice(2);
  assert.ok(args.every(a=>['--external','--save'].includes(a)));
  const report=await benchmark({external:args.includes('--external')});
  console.table(Object.fromEntries(Object.entries(report.routes).map(([k,v])=>[k,
    {first:v.firstMs,n:v.ms.n,p50:v.ms.p50,p95:v.ms.p95,p99:v.ms.p99,bytes:v.bytes.max}])));
  console.log(report.total,report.internal.samples);
  if(args.includes('--save'))console.log(JSON.stringify(save(report,'http')));
}
