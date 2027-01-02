// Inventory-enabled loopback only. No user supplied filesystem paths or uploads.
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { centroidReview } from '../contracts/shelf_observation.mjs';
import { shelfReader } from './inventory_shelf_api.mjs';
import { scenarioData } from './spatial_fixture.mjs';
import { r12Registration } from './spatial_registration.mjs';
import { indexedReplay, demandScenario } from './spatial_replay.mjs';
import { bindingReadiness } from './spatial_binding.mjs';
import { simulateLayout, scenarioNames } from './spatial_layout.mjs';
import { fields, assessCollection, planFromQuery } from './spatial_pilot.mjs';
import { sheets, headerOf, dictionary, blankManifest, planTemplate, pilotSchemaId } from '../dataset_manifest/spatial_pilot.mjs';

export const spatialBase='/retail/spatial/v1/';
const schemaVersion='spatial.api.1';
const releaseState='RESEARCH_ONLY';
const integer=(s,low,high)=>typeof s==='string' && /^(0|[1-9][0-9]{0,4})$/.test(s) && +s>=low && +s<=high;
const ensure=ok=>{if(!ok) throw Error('INVALID_QUERY');};
const rawNames=['site03.svg','site03.gltf'];
const opticalNames=['affine.svg','affine.gltf'];
const conditionalNames=['conditional.svg','conditional.gltf'];
const temporal=['day','review','known','snapshot'];
const numeric=['dx','dy','cx','cy','angle','quantity'];
const layoutParams=['scenario','shelf','target','camera','sku',...numeric];
const routes={
  'pilot.json':[...fields.map(([k])=>k),'zones'], 'templates.json':[],
  'readiness.json':[], 'geometry.json':['source','version','clip'], 'reconstruction.json':['version'],
  'motion.json':['clip'],'panels.json':['clip','version'],
  'cameras.json':['camera','controls','version'], 'inventory.json':temporal,
  'replay.json':temporal, 'conflicts.json':[...temporal,'offset','limit'],
  'evidence.json':[...temporal,'sku'], 'annotation.json':['sample','index'],
  'replenishment.json':[...temporal,'sku','quantity','leadTime','dailyDemand'],
  'simulation.json':['day','snapshot',...layoutParams],
  'photo.png':['image','version'], 'maps.json':['version'], 'image-study.json':[],
  'site03.svg':['version'],'site03.gltf':['version'],
  'surface.json':['version'],'affine.svg':['version'],'affine.gltf':['version'],
  'display.json':['version'],
  'floor.json':['version'],'conditional.svg':['version'],'conditional.gltf':['version'],
};
function parse(name,raw){
  const allowed=routes[name];
  ensure(typeof raw==='string' && raw.length<=480 && !/%(?![0-9a-f]{2})/i.test(raw));
  const q=Object.create(null);
  for(const [key,value] of new URLSearchParams(raw)){
    ensure(allowed.includes(key) && !Object.hasOwn(q,key) && /^[a-zA-Z0-9:_.-]+(?:,[a-zA-Z0-9_-]+)*$/.test(value)
      && value.length<=96);
    q[key]=value;
  }
  return q;
}

function failure(status,code){
  return {status,body:{schemaVersion,releaseState,code,status:'UNAVAILABLE'}};
}
function respond(meta,data){
  const body={schemaVersion,releaseState,sourceMode:meta.sourceMode,datasetId:meta.datasetId,
    sourceRevision:meta.sourceRevision,storeId:meta.storeId,sessionId:meta.sessionId,snapshotId:meta.snapshotId??null,
    geometryVersion:meta.geometryVersion,calibrationVersion:meta.calibrationVersion,mappingVersion:meta.mappingVersion,
    evidenceStatus:meta.evidenceStatus,physicalValidation:'NOT_EVALUATED',timestamp:meta.timestamp??null,
    freshness:meta.freshness??null,qualityFlags:meta.qualityFlags??[],data};
  return {status:200,body:{...body,checksum:evidenceChecksum(body)}};
}
const guardVersion=(actual,requested)=>{
  if(requested!==undefined && requested!==actual) throw Error('STALE_SELECTION');
};
const binary=(bytes,type,name)=>({status:200,bytes,type,name});

export function createSpatialApi(inventoryRoot,shopMapRoot='D:/ShopMap'){
  const shelves=shelfReader(inventoryRoot);
  async function query(path,raw='',signal){
    const name=path.slice(spatialBase.length);
    if(!path.startsWith(spatialBase) || !Object.hasOwn(routes,name)) return failure(404,'UNKNOWN_CAPABILITY');
    try{
      const q=parse(name,raw);
      signal?.throwIfAborted();
      if(name==='motion.json'||name==='panels.json'||q.source==='motion'){
        ensure(q.clip && (name==='motion.json'||/^[0-9a-f]{64}$/.test(q.version)));
        const {motionStudy}=await import('../dataset_manifest/spatial_motion.mjs');
        const item=motionStudy(q.clip,q.version);
        if(name==='panels.json'){
          const {opticalPanels}=await import('../dataset_manifest/spatial_panels.mjs');
          return respond(item.info,opticalPanels(item));
        }
        return respond(item.info,name==='geometry.json'?item.sample:item.summary);
      }
      ensure(q.clip===undefined);
      if(name==='display.json'){
        const {displayInfo,displayReview}=await import('../dataset_manifest/spatial_display.mjs');
        guardVersion(displayInfo.geometryVersion,q.version);
        return respond(displayInfo,displayReview);
      }
      if(name==='pilot.json'||name==='templates.json'){
        const meta={sourceMode:'metadata',datasetId:null,sourceRevision:pilotSchemaId,storeId:null,
          sessionId:null,geometryVersion:null,calibrationVersion:null,mappingVersion:null,evidenceStatus:'UNBOUND',
          qualityFlags:['METADATA_ONLY','NO_PRIVATE_ROWS','NO_AUTHORIZATION']};
        if(name==='pilot.json')return respond(meta,structuredClone(assessCollection(planFromQuery(q))));
        return respond(meta,{manifest:blankManifest(),plan:structuredClone(planTemplate),guide:dictionary(),
          csv:sheets.map(s=>({name:s.file.split('/').at(-1),header:headerOf(s),rule:s.rule}))});
      }
      if(name==='annotation.json'){
        ensure(/^(tray|phone)-[a-z]{3,15}$/.test(q.sample) && (!q.index || /^[0-9a-f]{64}$/.test(q.index)));
        const {annotationResults}=await import('../dataset_manifest/spatial_counts.mjs');
        const stats=annotationResults(q.sample);
        const reply=shelves.query('shelf-annotation','dataset=agrishelf&sample='+q.sample+(q.index?'&index='+q.index:''));
        const observation=centroidReview(reply.data);
        ensure(stats.example.annotated===observation.annotatedPointCount && stats.source===reply.data.archiveSha256);
        return respond({...observation,sourceMode:'real',evidenceStatus:'UNBOUND'},{observation,stats,index:reply.index});
      }
      if(name==='image-study.json'||q.source==='stills'){
        const {stillInfo,stillSummary,stillGeometry}=await import('../dataset_manifest/spatial_stills.mjs');
        if(name==='image-study.json')return respond(stillInfo,stillSummary);
        ensure(name==='geometry.json' && q.version);
        const g=await stillGeometry(inventoryRoot,q.version,signal);
        return respond({...stillInfo,datasetId:g.datasetId,storeId:g.storeId,sessionId:g.sessionId,
          geometryVersion:g.geometryVersion,calibrationVersion:g.calibrationVersion},g);
      }
      if(name==='floor.json'||q.source==='conditional'||conditionalNames.includes(name)){
        const {conditionalInfo:info,conditionalSummary,conditionalAsset}=await import('../dataset_manifest/spatial_floor.mjs');
        guardVersion(info.geometryVersion,q.version);
        if(name==='floor.json')return respond(info,conditionalSummary);
        ensure(q.version);
        const bytes=await conditionalAsset(inventoryRoot,name==='geometry.json'?'conditional-review.json':name,signal);
        return name==='geometry.json'?respond(info,bytes):
          binary(bytes,name.endsWith('svg')?'image/svg+xml':'model/gltf+json',name);
      }
      if(name==='geometry.json') ensure(['site03','r12','affine'].includes(q.source));
      if(q.source==='affine'||name==='surface.json'||opticalNames.includes(name)){
        const {affineInfo,surfaceAsset,surfaceSummary}=await import('../dataset_manifest/spatial_surface.mjs');
        guardVersion(affineInfo.geometryVersion,q.version);
        if(opticalNames.includes(name))return binary(await surfaceAsset(inventoryRoot,name,signal),
          name.endsWith('svg')?'image/svg+xml':'model/gltf+json',name);
        return respond(affineInfo,name==='geometry.json'?await surfaceAsset(inventoryRoot,'affine-review.json',signal):
          surfaceSummary());
      }
      if(q.source==='site03'||['reconstruction.json','photo.png','maps.json',...rawNames].includes(name)){
        const {researchFiles,siteInfo,siteSummary}=await import('../dataset_manifest/spatial_review.mjs');
        const files=researchFiles(inventoryRoot,shopMapRoot);
        guardVersion(siteInfo.geometryVersion,q.version);
        if(name==='photo.png') return binary(await files.photo(q.image,signal),'image/png');
        if(rawNames.includes(name)) return binary(await files.artifact(name,signal),
          name.endsWith('svg')?'image/svg+xml':'model/gltf+json',name);
        if(name==='maps.json'){
          // Separate local frames and checksums. No overlay onto publisher extrinsics.
          const maps=await files.maps(signal);
          return respond({...siteInfo,calibrationVersion:null,geometryVersion:null,
            qualityFlags:['SEPARATE_RECONSTRUCTION_FRAMES']},maps);
        }
        return respond({...siteInfo,qualityFlags:['UNVERIFIED_SCALE','NO_SURVEY','NO_PHYSICAL_SYNC']},
          name==='geometry.json'?await files.geometry(signal):siteSummary());
      }
      const {registry,dates,checksum}=await scenarioData();
      const a=registry.authority;
      const meta={...a,sourceMode:'synthetic',evidenceStatus:'SIMULATION_ONLY',qualityFlags:['SYNTHETIC_ONLY']};
      guardVersion(a.geometryVersion,q.version);
      if(name==='readiness.json'){
        let site03=false, photos=false, cached=false, shelf=false, reports=false, counts=false, affine=false;
        try {
          const {researchFiles}=await import('../dataset_manifest/spatial_review.mjs');
          const files=researchFiles(inventoryRoot,shopMapRoot);
          reports=true;
          const items=await Promise.allSettled([files.geometry(signal),files.photo('C1_f0045',signal),files.maps(signal)]);
          [site03,photos,cached]=items.map(i=>i.status==='fulfilled');
        } catch { /* Optional sources are independent of the synthetic replay. */ }
        try {
          const {surfaceAsset}=await import('../dataset_manifest/spatial_surface.mjs');
          affine=!!(await surfaceAsset(inventoryRoot,'affine-review.json',signal));
        } catch { /* Summary remains available without the local point sample. */ }
        try {shelf=shelves.query('shelf-catalog','dataset=agrishelf').data.cases.length===14;} catch { /* unavailable */ }
        if(shelf) try {
          const {annotationResults}=await import('../dataset_manifest/spatial_counts.mjs');
          counts=annotationResults('tray-apple').featureInput==='ORIGINAL_RGB_ONLY';
        } catch { /* The annotation viewer does not require count estimates. */ }
        signal?.throwIfAborted();
        return respond(meta,{registry:a.manifestChecksum,scenario:checksum,sourceReferences:registry.sourceReferences,
          status:'RESEARCH_ONLY',firstDay:dates[0],lastDay:dates.at(-1),days:dates.length,scenarioNames,
          capabilities:{replay:true,shopMap:true,site03,photos,cached,shelf,reports,counts,affine},
          sources:['agrishelf','site03','pilot','set-c','set-d','freshretailnet'].map(bindingReadiness)});
      }
      if(name==='geometry.json') return respond(meta,{...registry.geometry,
        // Placements belong to the selected knowledge day, never to the time-independent drawing.
        shelves:registry.geometry.shelves.map(({sku,...shelf})=>shelf),
        scene:registry.scene,display:registry.display,transformChain:registry.transformChain,
        mapChecksum:registry.mapScope.mapChecksum,sourceReferences:registry.sourceReferences});
      if(name==='cameras.json'){
        ensure(registry.geometry.cameras.some(c=>c.cameraId===q.camera));
        return respond(meta,await r12Registration(q.camera,q.controls?.split(',')??null));
      }
      ensure(integer(q.day,0,dates.length-1) && (q.review===undefined && q.known===undefined ||
        q.review==='1' && integer(q.known,+q.day+1,dates.length-1)));
      const snapshot=await indexedReplay(+q.day,{retrospective:q.review==='1',knownIndex:+(q.known??q.day)});
      signal?.throwIfAborted();
      guardVersion(snapshot.snapshotId,q.snapshot);
      if(name==='inventory.json') return respond(snapshot,snapshot);
      if(name==='simulation.json'){
        const input={};
        for(const key of layoutParams){
          if(!Object.hasOwn(q,key))continue;
          if(numeric.includes(key))ensure(/^-?(?:0|[1-9]\d{0,2})(?:\.\d)?$/.test(q[key]));
          input[key]=numeric.includes(key)?Number(q[key]):q[key];
        }
        return respond(snapshot,await simulateLayout(snapshot.index,input,snapshot.snapshotId));
      }
      if(name==='replay.json') return respond(snapshot,{timeline:snapshot.timeline,index:snapshot.index,
        knownAt:snapshot.knownAt,totalDays:snapshot.totalDays,retrospective:snapshot.retrospective});
      if(name==='conflicts.json'){
        ensure(integer(q.offset??'0',0,1000) && integer(q.limit??'20',1,40));
        const offset=+(q.offset??0),limit=+(q.limit??20);
        const records=snapshot.products.flatMap(p=>p.locations.filter(l=>l.conflict).map(l=>({sku:p.sku,...l})));
        return respond(snapshot,{offset,limit,total:records.length,items:records.slice(offset,offset+limit)});
      }
      const product=snapshot.products.find(p=>p.sku===q.sku);
      ensure(product);
      if(name==='evidence.json') return respond(snapshot,product);
      if(name==='replenishment.json'){
        ensure(!snapshot.retrospective && integer(q.quantity,1,100) && integer(q.dailyDemand,0,20) &&
          integer(q.leadTime,1,7));
        return respond(snapshot,demandScenario(snapshot,q.sku,{quantity:+q.quantity,leadTime:+q.leadTime,
          dailyDemand:+q.dailyDemand}));
      }
      return failure(404,'UNKNOWN_CAPABILITY');
    }catch(error){
      if(signal?.aborted) return failure(499,'CANCELLED');
      if(error.message==='STALE_SELECTION'||error.code==='STALE_SELECTION') return failure(409,'STALE_SELECTION');
      if(['INVALID_QUERY','INVALID_SCENARIO','UNKNOWN_PHOTO','INVALID_SAMPLE','CONTROL_SELECTION','CONTROL_COUNT','DEGENERATE_CONTROLS',
        'UNSTABLE_FIT'].includes(error.message)||error.code==='INVALID_QUERY') return failure(400,'INVALID_QUERY');
      return failure(503,'DATA_NOT_READY');
    }
  }
  return {query,close:()=>shelves.close()};
}

export async function serveSpatial(api,request,response,path,raw){
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  response.once('close',cancel);
  try{
    const result=request.method!=='GET'?failure(405,'METHOD_NOT_ALLOWED'):!api?failure(503,'INVENTORY_DISABLED'):
      await api.query(path,raw,controller.signal);
    if(response.destroyed || controller.signal.aborted) return;
    const data=result.bytes??Buffer.from(JSON.stringify(result.body));
    if(data.length>(result.bytes?1_500_000:524288)) return response.writeHead(413).end();
    response.writeHead(result.status,{'Content-Type':result.type??'application/json; charset=utf-8',
      ...(result.name?{'Content-Disposition':'attachment; filename="'+result.name+'"'}:{}),
      ...(result.status===405?{Allow:'GET'}:{})}).end(data);
  } finally { response.removeListener('close',cancel); }
}
