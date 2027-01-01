// Read-only adapter. The client can select control IDs but cannot supply a map or an approval.
import { readFileSync } from 'node:fs';
import { evidenceChecksum as hash, freezeEvidence } from '../contracts/evidence_state.mjs';
import { shopMapInventoryScope } from '../contracts/spatial_inventory.mjs';
import { check, projectXYZ } from '../shopmap/geometry.mjs';
import { coordinates, importScene, requireSyntheticMap } from '../shopmap/index.mjs';
import { enters } from '../shopmap/spatial.mjs';
import { estimatePlaneRegistration, intersectShelf } from '../shopmap/registration.mjs';
import { buildEvidenceStore, syntheticSource } from './evidence_state_simulation.mjs';
import { buildStoreDisplayGeometry } from './r14_store_geometry.mjs';
import { demoStoreConfiguration } from './store_camera_registration.mjs';

const catalog = JSON.parse(readFileSync(new URL('../../configs/research/spatial-r12-v1.json',import.meta.url),'utf8'));
const pin = '8c15c583751816327f09106439c64cbf9a0051e432e1b601c9137c5a06d31f69';
const {pins,rulers,controlSource,...scope} = catalog;
let ready;

export function spatialRegistry() {
  return ready ??= loadRegistry();
}

async function loadRegistry(){
  const {context,fixture} = buildEvidenceStore();
  const {cameras,scope:frame} = context.geometry;
  const display = buildStoreDisplayGeometry(fixture);
  const config = demoStoreConfiguration();
  check(hash(catalog)===pin && hash(cameras)===pins.cameras && hash(fixture.layout)===pins.layout &&
    hash(display)===pins.furnishings && hash(context.placements)===pins.placements &&
    frame.coordinateFrame===scope.coordinateFrame && frame.unit==='metre' && frame.id===scope.storeId &&
    frame.floorId===scope.floorId && frame.layoutVersion===scope.geometryVersion &&
    syntheticSource.manifestId===scope.sourceAuthority && syntheticSource.fixtureRevision===scope.sessionId &&
    syntheticSource.clockId===scope.clockId && syntheticSource.placementRevision===scope.mappingVersion &&
    config.store.id===scope.storeId && config.floor.layoutVersion===scope.geometryVersion, 'SPATIAL_MANIFEST');
  const [x,y,width,depth] = config.floor.bounds;
  check(x===0 && y===0 && frame.axes.x==='RIGHT' && frame.axes.y==='UP' &&
    frame.axes.z==='UP_FROM_FLOOR', 'SPATIAL_AXES');
  const objects = display.furnishings.map(f=>({
    id:f.id,kind:f.kind==='display'?'shelf':f.kind,rect:f.bounds,height:f.heightMetres,assumed_depth:false,
  }));
  const scene = {version:1,asset_type:'synthetic',synthetic_fixture:true,source:scope.sourceAuthority,store_id:scope.storeId,
    coordinate_system:coordinates,width,depth,walls:['front','back'],objects,
    quality:{connected:true,usable_for_review:true,floor_inlier_fraction:null},
    cameras:cameras.map(c=>({id:c.id,K:c.intrinsics,E:c.extrinsics,camera_xyz:c.position,
      resolutions:[[c.image.width,c.image.height]],floor_to_pixel:c.floorHomography,pixel_to_floor:c.inverseFloorHomography}))};
  // The fixture floor is specified exactly at Z=0. Verify all independent control points before declaring support.
  const controls = context.geometry.validation.controls;
  check(controls.length===4 && controls.every(c=>c.projectionResidualPixels<=1e-8 && c.floorResidualMetres<=1e-8),
    'SPATIAL_CONTROL');
  scene.quality.floor_inlier_fraction=controls.filter(c=>c.floorResidualMetres<=1e-8).length/controls.length;
  const map=await importScene(JSON.stringify(scene),scope.storeId,{synthetic:true});
  requireSyntheticMap(map);
  const shelves = config.shelves.map(s=>{
    const f=display.furnishings.find(o=>o.id===s.id);
    check(f?.zoneId===s.zoneId && hash(f.bounds)===hash(s.bounds) &&
      context.placements.some(p=>p.zoneId===s.zoneId && p.sku===s.sku),'SPATIAL_SHELF');
    return {shelfId:s.id,zoneId:s.zoneId,compartments:['display'],name:s.name,bounds:s.bounds,
      height:f.heightMetres,sku:s.sku};
  });
  const mapScope = shopMapInventoryScope(map,{storeId:scope.storeId,floorId:scope.floorId,
    geometryVersion:map.map_version,calibrationVersion:map.calibration_version,mapChecksum:hash(map),
    coordinateFrame:map.coordinate_system.frame_id,shelves});
  check(mapScope.status==='SYNTHETIC_ONLY','MAP_BRIDGE');
  const authority={...scope,calibrationVersion:pins.cameras,manifestChecksum:pin,status:'SYNTHETIC_ONLY',shelves};
  const transformChain=[{from:frame.coordinateFrame,to:mapScope.coordinateFrame,direction:'SOURCE_TO_SHOPMAP',
    kind:'IDENTITY',units:'model_unit',matrix:[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]}];
  const cameraRows = cameras.map((c,i)=>{
    const planeScope={storeId:scope.storeId,datasetId:scope.datasetId,sessionId:scope.sessionId,cameraId:c.id,
      calibrationVersion:pins.cameras,geometryVersion:scope.geometryVersion,planeId:scope.floorId,planeKind:'FLOOR',
      coordinateFrame:scope.coordinateFrame,resolution:[c.image.width,c.image.height]};
    const fit = rulers[c.id].map(([x,y,u,v],index)=>({scope:planeScope,id:'p'+(index+1),role:'FIT',
      planeXY:[x,y],pixel:[u,v]}));
    const held = controls.filter(k=>k.cameraId===c.id).map(row=>({scope:planeScope,id:row.id,role:'CHECK',
      planeXY:row.world,pixel:row.image}));
    const model = map.cameras[i];
    const targets = shelves.map(({shelfId,bounds:[x,y,X,Y],height})=>{
      const point=[(x+X)/2,(y+Y)/2,height];
      const pixel=projectXYZ(model,point);
      const hit=pixel && intersectShelf(model,pixel,{origin:[x,y,height],along:[1,0,0],up:[0,1,0],
        width:X-x,height:Y-y});
      // Synthetic display convention. The face towards the central aisle is a separate plane.
      const frontY = (y+Y)/2 < depth/2 ? Y : y;
      const faceCenter=[(x+X)/2,frontY,height/2];
      const facePixel=projectXYZ(model,faceCenter);
      const faceHit=facePixel && intersectShelf(model,facePixel,{origin:[x,frontY,0],along:[1,0,0],up:[0,0,1],
        width:X-x,height});
      const blocked=faceHit && objects.some(({rect:[l,b,r,t],height:h})=>enters(c.position,faceCenter,[l,b,0],[r,t,h]));
      return {shelfId,topCenter:point,pixel,projection:hit?'IN_RASTER':'OUTSIDE_RASTER',
        face:{center:faceCenter,pixel:facePixel,projection:!faceHit?'OUTSIDE_RASTER':blocked?'OCCLUDED':'VISIBLE_CANDIDATE',
          roundtripError:faceHit?Math.hypot(...faceHit.xyz.map((v,j)=>v-faceCenter[j])):null},
        roundtripError:hit?Math.hypot(...hit.xyz.map((v,j)=>v-point[j])):null};
    });
    return {cameraId:c.id,name:c.label,position:c.position,calibrationRef:c.calibrationRef,
      cameraParameters:model.camera_parameters,footprint:map.camera_visibility[i].polygon,
      controls:[...fit,...held],targets};
  });
  return freezeEvidence({authority,sourceReferences:[pin,...Object.values(pins)],transformChain,controlSource,
    scene:{schemaVersion:context.schemaVersion,scope:context.scope,layout:context.layout,geometry:context.geometry},
    display,mapScope,map,geometry:{bounds:config.floor.bounds,zones:config.zones,walls:display.walls,
      furnishings:display.furnishings,shelves,cameras:cameraRows,entrances:config.zones.filter(z=>z.kind==='entrance'),
      exits:config.zones.filter(z=>z.kind==='exit'),floorId:scope.floorId,geometryVersion:scope.geometryVersion,
      reconstructionVersion:map.map_version,measurementUnit:'model_unit',scaleVerified:false,
      scaleSource:'SYNTHETIC_FIXTURE',status:'SYNTHETIC_ONLY',coordinateFrame:frame.coordinateFrame,
      heightSource:'SYNTHETIC_DISPLAY_ASSUMPTION',confidence:null,uncertainty:'NOT_EVALUATED'}});
}

export async function r12Registration(cameraId, selected=null){
  const {geometry,controlSource} = await spatialRegistry();
  const cam=geometry.cameras.find(c=>c.cameraId===cameraId);
  check(cam,'UNKNOWN_CAMERA');
  const ids = cam.controls.filter(c=>c.role==='FIT').map(c=>c.id);
  check(selected===null || Array.isArray(selected) && selected.length<=ids.length &&
    new Set(selected).size===selected.length && selected.every(id=>ids.includes(id)),'CONTROL_SELECTION');
  const rows=cam.controls.filter(c=>c.role==='CHECK' || selected===null || selected.includes(c.id));
  return freezeEvidence({...estimatePlaneRegistration(cam.controls[0].scope,rows),controlSource,
    sourceMode:'synthetic',controls:cam.controls,targets:cam.targets,physicalValidation:'NOT_EVALUATED'});
}
