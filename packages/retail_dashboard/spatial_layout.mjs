// Counterfactuals only. Never feed a derived position, quantity or calibration into an observed reducer.
import { evidenceChecksum as hash, freezeEvidence } from '../contracts/evidence_state.mjs';
import { cameraParameters, check, dot, floorProjection, footprint, inverse3 } from '../shopmap/geometry.mjs';
import { spatialRegistry } from './spatial_registration.mjs';
import { indexedReplay } from './spatial_replay.mjs';
import { accessModel, measureSpatialAccess } from './spatial_access.mjs';

const version='spatial.simulation.1';
export const scenarioNames=freezeEvidence({
  S0:'Bố trí tham chiếu', S1:'Di chuyển kệ', S2:'Xoay kệ', S3:'Đổi vị trí SKU', S4:'Di chuyển camera',
  S5:'Mất camera', S6:'Chắn một phần lối giữa', S7:'Chia cắt lối đi', S8:'Bổ sung từ kho lên kệ', S9:'Đổi kệ và camera',
});
const allowed={
  S0:[], S1:['shelf','dx','dy'],S2:['shelf','angle'],S3:['shelf','sku','target'],
  S4:['camera','cx','cy'],S5:['camera'],S6:[],S7:[],S8:['shelf','sku','quantity'],
  S9:['shelf','dx','dy','camera','cx','cy'],
};
const finite=(v,min,max)=>Number.isFinite(v) && v>=min && v<=max && Math.abs(Math.round(v*10)-v*10)<1e-8;
const validate=condition=>check(condition,'INVALID_SCENARIO');
const round=x=>Math.round(x*1e8)/1e8;
function options(input,registry,snapshot){
  validate(input && Object.getPrototypeOf(input)===Object.prototype && typeof input.scenario==='string' &&
    Object.hasOwn(allowed,input.scenario));
  const {scenario}=input;
  const keys=allowed[scenario];
  validate(Object.keys(input).every(k=>k==='scenario'||keys.includes(k)));
  const {shelves,cameras}=registry.geometry;
  const defaults={shelf:scenario==='S3'?'featured-display':'essentials-shelf',dx:0,dy:2.5,angle:90,
    sku:scenario==='S3'?'VN-BANH-01':'VN-GAO-01',target:'essentials-shelf',
    camera:'synthetic-camera-b',cx:-2,cy:.5,quantity:3};
  const args={scenario};
  for(const k of keys)args[k]=Object.hasOwn(input,k)?input[k]:defaults[k];
  if(keys.includes('shelf'))validate(shelves.some(s=>s.shelfId===args.shelf));
  if(keys.includes('camera'))validate(cameras.some(c=>c.cameraId===args.camera));
  if(keys.includes('sku'))validate(snapshot.products.some(p=>p.sku===args.sku));
  if(keys.includes('target'))validate(shelves.some(s=>s.shelfId===args.target) && args.target!==args.shelf);
  if(keys.includes('quantity'))validate(Number.isInteger(args.quantity) && args.quantity>=1 && args.quantity<=100);
  if(keys.includes('angle'))validate([90,180,270].includes(args.angle));
  if(keys.includes('dx'))validate(finite(args.dx,-12,12) && finite(args.dy,-8,8));
  if(keys.includes('cx'))validate(finite(args.cx,-12,12) && finite(args.cy,-8,8));
  return args;
}

function fromRegistry(registry,snapshot){
  const {geometry:g,scene,map}=registry;
  const boxes=g.furnishings.map(f=>{
    const Y=f.bounds[3];
    const shelf=g.shelves.find(s=>s.shelfId===f.id);
    const face=g.cameras[0].targets.find(t=>t.shelfId===f.id)?.face;
    check(!shelf || face,'SHELF_FACE');
    return {id:f.id,kind:f.kind,label:f.label,rect:f.bounds,height:f.heightMetres,angle:0,
      face:shelf?{center:face.center,normal:[0,face.center[1]===Y?1:-1]}:null};
  });
  return {bounds:g.bounds,zones:scene.layout.zones,walls:g.walls,boxes,
    cameras:map.cameras.map((c,i)=>({...c,footprint:g.cameras[i].footprint,
      online:!snapshot.disconnected.includes(c.camera_id)}))};
}

function relocateCamera(c,{cx,cy},bounds){
  const {K,E,resolution,center:[u,v,z]}=c.camera_parameters;
  const x=round(u+cx),y=round(v+cy);
  validate(x>=bounds[0] && y>=bounds[1] && x<=bounds[2] && y<=bounds[3]);
  const center=[x,y,z];
  const moved=E.map(row=>[...row.slice(0,3),-dot(row.slice(0,3),center)]);
  const H=floorProjection(K,moved);
  c.camera_parameters=cameraParameters({K,E:moved,camera_xyz:center,resolutions:[resolution],
    floor_to_pixel:H,pixel_to_floor:inverse3(H)});
  c.footprint=footprint(c,bounds[2],bounds[3]);
}
function moveShelf(b,{angle=0,dx=0,dy=0}){
  const [x,y,X,Y]=b.rect;
  const cx=(x+X)/2,cy=(y+Y)/2;
  const [a,beta]=[Math.round(Math.cos(angle*Math.PI/180)),Math.round(Math.sin(angle*Math.PI/180))];
  const rotate=([u,v])=>[round(a*u-beta*v),round(beta*u+a*v)];
  const move=([u,v])=>rotate([u-cx,v-cy]).map((p,i)=>round(p+(i===0?cx+dx:cy+dy)));
  const [l,d]=move([x,y]),[r,t]=move([X,Y]);
  b.rect=[Math.min(l,r),Math.min(d,t),Math.max(l,r),Math.max(d,t)];
  b.face={center:[...move(b.face.center),b.face.center[2]],normal:rotate(b.face.normal)};
  b.angle=angle;
}
function derive(model,args){
  const output=structuredClone(model);
  const {scenario:s,shelf,camera}=args;
  if(['S1','S2','S9'].includes(s))moveShelf(output.boxes.find(b=>b.id===shelf),args);
  if(['S4','S9'].includes(s))relocateCamera(output.cameras.find(c=>c.camera_id===camera),args,output.bounds);
  if(s==='S5')output.cameras.find(c=>c.camera_id===camera).online=false;
  if(s==='S6'||s==='S7'){
    output.boxes.push({id:'temporary-barrier',kind:'barrier',label:'Vật cản giả định',
      rect:s==='S6'?[5.1,2.4,5.4,5.5]:[5.1,0,5.4,8],height:1.5,face:null,angle:0});
  }
  return output;
}

function inventoryChange(snapshot,args,baseline){
  const {sku,shelf,scenario,target,quantity}=args;
  if(!sku)return null;
  const p=snapshot.products.find(p=>p.sku===sku);
  const row=p.locations.find(l=>l.placement?.shelfId===shelf);
  const info={sku,sourceShelf:shelf,storeOnHand:p.inventory.onHand,shelfOnHand:null,
    ledgerSnapshot:p.inventory.snapshotId,observedStateChanged:false};
  const block=reason=>({...info,status:'BLOCKED_EVIDENCE',reason});
  if(!row)return block('NO_ACTIVE_PLACEMENT');
  if(row.status!=='BOUND_SYNTHETIC')return block(row.reason==='SHELF_SOURCE_CONFLICT'?row.reason:'HOLD_FOR_REVIEW');
  if(scenario==='S3'){
    if(p.placements.some(m=>m.shelfId===target))return block('DUPLICATE_TARGET');
    const before=p.placements.map(m=>m.shelfId);
    return {...info,status:'SIMULATION_ONLY',targetShelf:target,before,after:before.map(id=>id===shelf?target:id),
      placementId:row.placement.placementId,observationCarried:false,authorizationStatus:'NO_WRITEBACK'};
  }
  if(p.inventory.sourceQuality!=='OBSERVED' || info.storeOnHand===null || info.storeOnHand<quantity)
    return block('NEED_SUFFICIENT_BALANCE');
  if(!baseline.reachability.shelves.find(s=>s.shelfId===shelf)?.reachable)return block('NO_ACCESS');
  return {...info,status:'SIMULATION_ONLY',assumption:'AT_LEAST_REQUESTED_UNITS_IN_BACKROOM_AND_ROOM_ON_SHELF',
    backroomDelta:-quantity,displayDelta:quantity,storeDelta:0,afterStoreOnHand:info.storeOnHand,afterShelfOnHand:null,
    observationCarried:false,authorizationStatus:'NO_WRITEBACK'};
}

const measured=new Map();
function analyze(model){
  const key=hash(model);
  if(!measured.has(key)){
    const {boxes,cameras,bounds,walls}=model;
    // The optical model is unchanged when a feed is lost.
    const geometryChecksum=hash({...model,cameras:cameras.map(({online,...rest})=>rest)});
    const projection=cameras.map(c=>({cameraId:c.camera_id,online:c.online,center:c.camera_parameters.center,footprint:c.footprint}));
    measured.set(key,freezeEvidence({geometryChecksum,bounds,boxes,walls,cameras:projection,
      calibrationChecksum:hash(cameras.map(c=>c.camera_parameters)),...measureSpatialAccess(model)}));
    if(measured.size>24)measured.delete(measured.keys().next().value);
  }
  return measured.get(key);
}

export async function simulateLayout(index,input,expectedSnapshot){
  const snapshot=await indexedReplay(index);
  if(expectedSnapshot!==undefined)check(snapshot.snapshotId===expectedSnapshot,'STALE_SELECTION');
  const registry=await spatialRegistry();
  const args=options(input,registry,snapshot);
  const model=fromRegistry(registry,snapshot);
  const baseline=analyze(model);
  const changed=derive(model,args);
  const derived=analyze(changed);
  const inventory=inventoryChange(snapshot,args,baseline);
  const changes=changed.boxes.filter((b,i)=>!model.boxes[i] || hash(b)!==hash(model.boxes[i])).map(b=>b.id);
  changes.push(...changed.cameras.filter((c,i)=>hash(c)!==hash(model.cameras[i])).map(c=>c.camera_id));
  if(inventory?.status==='SIMULATION_ONLY')changes.push(inventory.sku);
  const a=baseline.reachability,b=derived.reachability,c=baseline.coverage,d=derived.coverage;
  const body={schemaVersion:version,releaseState:'RESEARCH_ONLY',evidenceStatus:'SIMULATION_ONLY',sourceMode:'synthetic',
    physicalValidation:'NOT_EVALUATED',observedStateChanged:false,storeId:snapshot.storeId,datasetId:snapshot.datasetId,
    sessionId:snapshot.sessionId,geometryVersion:snapshot.geometryVersion,mappingVersion:snapshot.mappingVersion,
    calibrationVersion:snapshot.calibrationVersion,sourceReferences:snapshot.sourceReferences,
    replay:{day:index,date:snapshot.date,snapshotId:snapshot.snapshotId,snapshotChecksum:snapshot.checksum},
    input:args,scenarioName:scenarioNames[args.scenario],assumptions:accessModel,changedObjects:changes,
    baseline,derived,inventory,geometryAdmissible:derived.collisions.length===0,
    comparison:{walkableArea:round(b.walkableArea-a.walkableArea),reachableArea:round(b.reachableArea-a.reachableArea),
      visibleCells:d.visibleCells-c.visibleCells,visibleFaces:d.visibleFaces-c.visibleFaces,
      unreachableShelves:b.unreachableShelves-a.unreachableShelves,occludedCells:d.occludedCells-c.occludedCells},
    limits:['MODEL_UNITS_ONLY','STATIC_BOXES','NO_SAFETY_OR_SALES_CLAIM','NO_OBSERVATION_TRANSFER','NO_REAL_CALIBRATION_CHANGE']};
  return freezeEvidence({...body,checksum:hash(body)});
}
