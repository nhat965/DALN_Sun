// Map-only conditional poses. Only attach frames whose measured depth supports the selected cell.
import { read, pinnedJson } from './spatial_report.mjs';
import { reviewArtifact, siteInfo, siteSummary } from './spatial_review.mjs';
import { freezeEvidence } from '../contracts/evidence_state.mjs';
import { cameraParameters, check, floorProjection, inverse3, projectFloor } from '../shopmap/geometry.mjs';

const runPin='266704d6660e8eb4aa4d88df33305ed4f80b7dcde7c15ec6a2be983693b36606';
const tracePin='8ae8d0ff623201e93dfb7553ffc8e24c3188f1deb12d8e29e098b3ae4eea620f';
const run=read('conditional_pose',runPin);
const trace=read('floor_evidence',tracePin);
const screenPin='f7bb03be572a291ec729d9d5d09330185707e2b998e1dadf10db0894b9465a79';
const screen=read('floor_screen',screenPin);
const protocol=pinnedJson(new URL('../../configs/research/spatial-site03-floor-screen-v1.json',import.meta.url),screen.protocolLF);
const parent=siteSummary();
const order=parent.coverage.cameras.map(c=>c.cameraId);
const choice=run.selected;
const model=run.geometry;
const checkScope=r=>r.releaseState==='RESEARCH_ONLY' && r.scope.manifestLF===siteInfo.sourceReferences[0] &&
  r.scope.revision===siteInfo.sourceRevision && r.scope.datasetId===siteInfo.datasetId &&
  r.scope.siteId===siteInfo.storeId && r.scope.sessionId===siteInfo.sessionId && r.scope.license===siteInfo.license &&
  !r.scope.physicalSyncVerified && !r.scaleVerified && r.physicalAccuracy===null && r.evidenceStatus==='MAP_ONLY';
check(checkScope(run) && checkScope(trace) && trace.parentLF===runPin && run.binding==='UNBOUND' &&
  trace.bindingStatus==='UNBOUND' && run.optimization[choice].eligible && run.fit.every(f=>!run.held.includes(f)) &&
  run.component.every((id,i)=>order.includes(id) && model.cameras[i]===id && !run.isolated.includes(id)) &&
  trace.geometryVersion===model.geometryVersion && trace.calibrationVersion===model.calibrationVersion &&
  trace.coordinateFrame===model.coordinateFrame && trace.coordinateFrame==='conditional:'+model.calibrationVersion &&
  model.geometryVersion!==siteInfo.geometryVersion && model.calibrationVersion!==siteInfo.calibrationVersion &&
  parent.inputs.every(i=>run.sourceChecksums[i.imageId]===i.sourceChecksum) &&
  trace.points.length===run.grids[choice].fit.multiViewFloorCells,'FLOOR_STUDY');
check(checkScope(screen) && screen.geometryVersion===model.geometryVersion && screen.bindingStatus==='UNBOUND' &&
  screen.calibrationVersion===model.calibrationVersion && screen.coordinateFrame===model.coordinateFrame &&
  screen.parentLF===tracePin && protocol.traceLF===tracePin && protocol.geometryParentLF===runPin &&
  screen.review.cells.length===trace.points.length && screen.review.total===trace.points.length &&
  screen.scoreFrame===protocol.evaluation.scoreFrame && ![...run.fit,...run.held].includes(screen.scoreFrame) &&
  screen.fitFrame===protocol.evaluation.fitFrame && run.fit.includes(screen.fitFrame) &&
  run.component.every(id=>screen.cameras['C'+(order.indexOf(id)+1)].cameraId===id),'SCREEN_STUDY');

export const conditionalInfo=freezeEvidence({...siteInfo,geometryVersion:model.geometryVersion,
  calibrationVersion:model.calibrationVersion,qualityFlags:['CONDITIONAL_POSES','NO_SURVEY','NO_PHYSICAL_SYNC','UNBOUND']});
const methods=['publisher','optical','fixed','regularized'];
const trials=methods.map(method=>{
  const {agreement,depth,pairs}=run.scores[method];
  const grid=run.grids[method];
  check(pairs.length===agreement.comparablePairs &&
    pairs.reduce((n,r)=>n+r.separated.accepted,0)===agreement.separated.candidate,'FLOOR_SCORE');
  return {method,separated:agreement.separated,depth:depth.totals,
    repeat:grid?.repeat??null,heldUnknown:grid?.held.unknownCells??null};
});
const pointCount=trace.points.length;
export const conditionalSummary=freezeEvidence({selected:choice,coordinateFrame:model.coordinateFrame,
  parentGeometryVersion:siteInfo.geometryVersion,sourceReferences:[runPin,tracePin,run.protocolLF,run.parentLF,screenPin,screen.protocolLF],
  bindingStatus:'UNBOUND',cameras:run.component,isolated:run.isolated,order,fit:run.fit,held:run.held,trials,
  pairs:run.scores[choice].pairs.map(r=>({cameras:r.cameras,accepted:r.separated.accepted,
    matches:r.separated.symmetricEpipolarPx.n,medianPx:r.separated.symmetricEpipolarPx.p50})),
  cameraShifts:run.optimization[choice].shifts,edges:run.optimization[choice].edges.map(r=>({
    pair:r.pair,accepted:r.accepted,spanning:r.spanning})),
  screen:{review:screen.review.all,both:screen.review.repeatedAndStable,methods:screen.totals,
    fitFrame:screen.fitFrame,scoreFrame:screen.scoreFrame,regions:protocol.regions,
    insetPx:protocol.labelScope.insetPx,frames:screen.reviewedFrames},
  floor:{pointCount,repeated:trace.repeated,stable:trace.stable,yaw:trace.yawSensitivityDeg,band:trace.floorBand,
    both:trace.points.filter(p=>p.stableViews>=2 && p.repeatedViews>=2).length,
    window:run.grids[choice].fit.windowCells,unknown:run.grids[choice].fit.unknownCells}});

function cells(g){
  const {floorEvidence:grid}=g;
  const cameras=new Map(g.cameras.map(c=>{
    const K=c.intrinsicMatrix,E=c.worldToCamera,H=floorProjection(K,E);
    return [c.cameraId,{camera_parameters:cameraParameters({K,E,resolutions:[c.resolution],
      camera_xyz:c.cameraToWorld.slice(0,3).map(row=>row[3]),floor_to_pixel:H,pixel_to_floor:inverse3(H)})}];
  }));
  const sources=new Map(parent.inputs.map(i=>[i.imageId,i]));
  const slots=grid.floor.flatMap(([y,a,b])=>Array.from({length:b-a},(_,i)=>[a+i,y]));
  check(slots.length===pointCount && slots.length<=512,'FLOOR_ROWS');
  return trace.points.map(({column,row,evidence,repeatedViews,stableViews},index)=>{
    check(slots[index][0]===column && slots[index][1]===row,'FLOOR_CELL');
    const xy=[column,row].map((n,i)=>grid.bounds[i]+(n+.5)*grid.cellSize);
    const review=screen.review.cells[index];
    check(index===review.index && Object.keys(review.reviews).length===evidence.length,'SCREEN_CELL');
    const images=new Set();
    const views=new Map();
    for(const [imageId,residual,stable] of evidence){
      const source=sources.get(imageId);
      const id=source?.cameraId;
      check(cameras.has(id) && !images.has(imageId) && run.fit.includes(source.frame) &&
        trace.frames.includes(source.frame) && Math.abs(residual)<=trace.floorBand &&
        grid.cameras.find(c=>c.cameraId===id)?.floor.some(([y,a,b])=>row===y && a<=column && column<b),'FLOOR_FRAME');
      images.add(imageId);
      if(!views.has(id)){
        const pixel=projectFloor(cameras.get(id),xy);
        check(pixel,'FLOOR_RASTER');
        views.set(id,{cameraId:id,pixel,images:[]});
      }
      const region=review.reviews[imageId];
      check(region!==undefined && (region==='UNREVIEWED'||screen.reviewedFrames.includes(source.frame)),'SCREEN_TIME');
      views.get(id).images.push({imageId,frame:source.frame,sourceChecksum:source.sourceChecksum,
        photo:source.checksumDomain==='rectified_png',residual,stable,region});
    }
    const support=[...views.values()];
    check(support.length>=2 && support.filter(v=>v.images.length>1).length===repeatedViews &&
      support.filter(v=>v.images.some(i=>i.stable)).length===stableViews,'FLOOR_VOTES');
    return {index,xy,support,repeatedViews,stableViews,review:review.status};
  });
}

export async function conditionalAsset(root,name,signal){
  check(['conditional-review.json','conditional.svg','conditional.gltf'].includes(name),'REPORT_ARTIFACT');
  const bytes=await reviewArtifact(root,name,run.artifacts[name],signal);
  if(name!=='conditional-review.json')return bytes;
  const g=JSON.parse(bytes);
  check(g.evidenceStatus==='MAP_ONLY' && g.bindingStatus==='UNBOUND' && !g.scaleVerified &&
    g.datasetId===siteInfo.datasetId && g.sessionId===siteInfo.sessionId && g.storeId===siteInfo.storeId &&
    g.model===choice && g.coordinateFrame===model.coordinateFrame && g.geometryVersion===model.geometryVersion &&
    g.calibrationVersion===model.calibrationVersion && g.sourceReferences.includes(run.protocolLF) &&
    g.cloud.samples.length===model.displayed && g.cameras.length===run.component.length &&
    g.cameras.every((c,i)=>c.cameraId===run.component[i] && c.calibrationVersion===g.calibrationVersion &&
      c.coordinateFrame===g.coordinateFrame && c.evidenceStatus==='CONDITIONAL_POSE_CANDIDATE'),'FLOOR_SCOPE');
  return {geometry:g,cells:cells(g)};
}
