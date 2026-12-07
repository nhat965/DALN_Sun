const PIN = '7b2f3a6e2564f179ef33947bf2ef890d82817b02';
const MAP = {file:'citic_map_765x405_cps.png',width:765,height:405,pixelsPerMetre:25};
const IMAGE_SIZES = {HallSeg:[720,576], HallWide:[1280,720]};
const EPS = 1e-10;
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const tuple = (value,length) => Array.isArray(value) && value.length === length && value.every(finite);
const matrix = (value,rows,cols) => Array.isArray(value) && value.length === rows && value.every(row => tuple(row,cols));
const require = (condition,message) => { if (!condition) throw new TypeError(message); };
const cross = ([ax,ay],[bx,by]) => ax*by-ay*bx;
const difference = ([ax,ay],[bx,by]) => [ax-bx,ay-by];
const determinant = ([a,b,c]) => a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]);
const dot = (a,b) => a.reduce((sum,v,i)=>sum+v*b[i],0);
const transpose = (a) => a[0].map((_,x)=>a.map(row=>row[x]));
const multiply = (a,b) => a.map(row=>transpose(b).map(column=>dot(row,column)));
const projectivePoint = (m,[x,y]) => m.map(row=>dot(row,[x,y,1]));
const result = (status,point=null,reason) => reason ? {status,point,reason} : {status,point};
const extents = [0,0,MAP.width/MAP.pixelsPerMetre,MAP.height/MAP.pixelsPerMetre];
const isMapConfig = config => config?.pix_per_m === MAP.pixelsPerMetre && config.normal_y_axis === false &&
  tuple(config.pix_offset,2) && config.pix_offset.every(value=>value===0) &&
  (config.file===undefined || config.file===MAP.file);
const inBounds = ([x,y],[left,top,right,bottom]) => x>=left-EPS && x<=right+EPS && y>=top-EPS && y<=bottom+EPS;
const inImage = ([u,v],camera) => u>=-EPS && v>=-EPS && u<camera.imageWidth && v<camera.imageHeight;
const samePoint = (a,b) => a.every((value,i)=>Math.abs(value-b[i])<=EPS);
const immutable = value => {
  if(value && typeof value==='object'){ Object.values(value).forEach(immutable); Object.freeze(value); }
  return value;
};

export function worldToMapPixel(point,config){
  if(!tuple(point,2)||!isMapConfig(config))return result('INVALID',null,'MALFORMED_POINT_OR_CITIC_MAP_CONFIG');
  if(!inBounds(point,extents))return result('OUT_OF_BOUNDS',null,'OUTSIDE_PUBLISHER_MAP');
  return result('VALID',point.map((value,axis)=>value*config.pix_per_m+config.pix_offset[axis]));
}
export function mapPixelToWorld(point,config){
  if(!tuple(point,2)||!isMapConfig(config))return result('INVALID',null,'MALFORMED_POINT_OR_CITIC_MAP_CONFIG');
  if(!inBounds(point,[0,0,MAP.width,MAP.height]))return result('OUT_OF_BOUNDS',null,'OUTSIDE_PUBLISHER_RASTER_EXTENT');
  return result('VALID',point.map((value,axis)=>(value-config.pix_offset[axis])/config.pix_per_m));
}

export function containsPoint(point,polygon){
  if(!tuple(point,2)||!Array.isArray(polygon)||polygon.length<3||!polygon.every(vertex=>tuple(vertex,2)))return false;
  let inside=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
    const a=polygon[j],b=polygon[i],edge=difference(b,a),delta=difference(point,a);
    if(Math.abs(cross(edge,delta))<=EPS && inBounds(point,[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])]))return true;
    if((a[1]>point[1])!==(b[1]>point[1]) && point[0]<a[0]+edge[0]*delta[1]/edge[1])inside=!inside;
  }
  return inside;
}

function inverse(m){
  require(matrix(m,3,3),'Malformed CITIC homography');
  const volume=m.reduce((product,row)=>product*Math.hypot(...row),1);
  const d=determinant(m);
  require(volume>0 && Number.isFinite(volume) && Number.isFinite(d) && Math.abs(d)>EPS*volume,'Rank-deficient CITIC homography');
  return m[0].map((_,row)=>m.map((_,col)=>{
    const minor=m.filter((_,i)=>i!==col).map(values=>values.filter((_,i)=>i!==row));
    return (((row+col)%2?-1:1)*(minor[0][0]*minor[1][1]-minor[0][1]*minor[1][0]))/d;
  }));
}

function normalizedHomogeneous(m, point){
  const [x,y,scale]=projectivePoint(m,point);
  const denominatorScale=Math.abs(m[2][0]*point[0])+Math.abs(m[2][1]*point[1])+Math.abs(m[2][2]);
  if(!Number.isFinite(scale)||Math.abs(scale)<=EPS*denominatorScale)return result('HORIZON',null,'PROJECTIVE_DENOMINATOR_NEAR_ZERO');
  const value=[x/scale,y/scale];
  if(!value.every(finite))return result('INVALID',null,'NONFINITE_PROJECTED_POINT');
  return result('VALID',value);
}

function rodrigues(rvec){
  const theta=Math.hypot(...rvec);
  if(theta===0)return [[1,0,0],[0,1,0],[0,0,1]];
  const [x,y,z]=rvec.map(value=>value/theta);
  const antisymmetric=[[0,-z,y],[z,0,-x],[-y,x,0]];
  const axis=[x,y,z];
  return axis.map((a,i)=>axis.map((b,j)=>(i===j?Math.cos(theta):0)+(1-Math.cos(theta))*a*b+Math.sin(theta)*antisymmetric[i][j]));
}

function pinhole(calibration,position){
  const {intr_mtx:K,R_t_mat:Rt,tvec,rvec}=calibration;
  require(calibration.distortion===false && calibration.map_coord_direction==='left-handed' &&
    matrix(K,3,3) && matrix(Rt,3,4) && tuple(tvec,3) && tuple(rvec,3),'Malformed HallWide calibration');
  require(K[0][0]>0 && K[1][1]>0 && samePoint(K[2],[0,0,1]),'Unsupported HallWide intrinsics');
  const R=Rt.map(row=>row.slice(0,3)), t=Rt.map(row=>row[3]);
  const expected=rodrigues(rvec);
  const rotationResidual=Math.max(...R.flatMap((row,i)=>row.map((value,j)=>Math.abs(value-expected[i][j]))));
  require(rotationResidual<1e-6 && Math.abs(determinant(R)-1)<1e-6 && samePoint(tvec,t),'Inconsistent HallWide extrinsics');
  const ground=multiply(K,Rt.map(([x,y,,d])=>[x,y,d]));
  const groundDepth=Rt[2].filter((_,index)=>index!==2);
  const center=transpose(R).map(row=>-dot(row,t));
  return {worldToImageMatrix:ground,imageToWorldMatrix:inverse(ground),groundDepth,
    reportedPosition:[...position],derivedOpticalCenter:center,rotationMatrixMaxResidual:rotationResidual,
    sourceToOpticalCenterDistanceMetres:Math.hypot(...center.map((value,i)=>value-position[i]))};
}

export function normalizeCameras(roomMap,cameraNodes){
  require(isMapConfig(roomMap?.image),'CITIC map must use the pinned 25 px/m Y-down raster');
  require(Array.isArray(cameraNodes) && cameraNodes.length===2 &&
    new Set(cameraNodes.map(node=>node?.name)).size===2 &&
    cameraNodes.every(node=>Object.hasOwn(IMAGE_SIZES,node?.name)),'Expected exactly HallSeg and HallWide for capture3');
  return cameraNodes.map(node=>{
    const {name:id,image,position,calibration,visibility_polygon:polygon}=node;
    const [imageWidth,imageHeight]=IMAGE_SIZES[id];
    require(image?.width===imageWidth && image?.height===imageHeight && tuple(position,3) &&
      inBounds(position,extents) && position[2]>0 && Array.isArray(polygon) && polygon.length>=3 &&
      polygon.every(vertex=>tuple(vertex,2)&&inBounds(vertex,extents)) && calibration,'Invalid camera geometry '+id);
    const magnitude=Math.abs(polygon.reduce((sum,point,i)=>sum+cross(point,polygon[(i+1)%polygon.length]),0));
    require(magnitude>EPS,'Degenerate coverage polygon '+id);
    const base = {id,sensorId:'mono0',imageWidth,imageHeight,position:[...position],coveragePolygon:polygon.map(point=>[...point]),
      registrationStatus:'PUBLISHER_CALIBRATION',imageCoordinateSpace:'ENCODED_FULL_MONO_PIXELS',
      limitations:['Publisher visibility region. Independent physical coverage and localization accuracy are NOT_EVALUATED.']};
    if(id==='HallSeg'){
      require(matrix(calibration.homography,3,3),'Missing HallSeg image-to-world homography');
      return immutable({...base,calibrationKind:'IMAGE_TO_MAP_HOMOGRAPHY',imageToWorldMatrix:calibration.homography.map(row=>[...row]),
        worldToImageMatrix:inverse(calibration.homography)});
    }
    const computed = pinhole(calibration,position);
    return immutable({...base,...computed,calibrationKind:'PINHOLE_GROUND_HOMOGRAPHY',
      limitations:[...base.limitations,'Published camera marker and derived optical center retain their separate meanings.']});
  });
}

function projectionValid(camera,image,world){
  if(camera.groundDepth && dot(camera.groundDepth,[...world,1])<=EPS)return result('BEHIND_CAMERA',null,'NONPOSITIVE_CAMERA_DEPTH');
  if(!inBounds(world,extents))return result('OUT_OF_BOUNDS',null,'OUTSIDE_PUBLISHER_MAP');
  if(!inImage(image,camera))return result('OUT_OF_BOUNDS',null,'OUTSIDE_ENCODED_IMAGE');
}
function checkedCamera(camera,direction){
  return camera && Object.hasOwn(IMAGE_SIZES,camera.id) && IMAGE_SIZES[camera.id][0]===camera.imageWidth &&
    IMAGE_SIZES[camera.id][1]===camera.imageHeight && matrix(camera[direction+'Matrix'],3,3);
}
export function imageToWorld(camera,point){
  if(!tuple(point,2)||!checkedCamera(camera,'imageToWorld'))return result('INVALID',null,'MALFORMED_MONO_PIXEL_OR_CAMERA');
  if(!inImage(point,camera))return result('OUT_OF_BOUNDS',null,'OUTSIDE_ENCODED_IMAGE');
  const projected=normalizedHomogeneous(camera.imageToWorldMatrix,point);
  if(projected.status!=='VALID')return projected;
  return projectionValid(camera,point,projected.point)??{...projected,inPublisherCoverage:containsPoint(projected.point,camera.coveragePolygon)};
}
export function worldToImage(camera,point){
  if(!tuple(point,2)||!checkedCamera(camera,'worldToImage'))return result('INVALID',null,'MALFORMED_WORLD_POINT_OR_CAMERA');
  if(!inBounds(point,extents))return result('OUT_OF_BOUNDS',null,'OUTSIDE_PUBLISHER_MAP');
  if(camera.groundDepth && dot(camera.groundDepth,[...point,1])<=-EPS)return result('BEHIND_CAMERA',null,'NONPOSITIVE_CAMERA_DEPTH');
  const projected=normalizedHomogeneous(camera.worldToImageMatrix,point);
  if(projected.status!=='VALID')return projected;
  return projectionValid(camera,projected.point,point)??{...projected,inPublisherCoverage:containsPoint(point,camera.coveragePolygon)};
}

function normalizeRooms(raw){
  require(Array.isArray(raw) && raw.length===10,'Unexpected CITIC publisher room data');
  const rooms=[], identities=new Set();
  let markers;
  for(const row of raw){
    if(row && !Object.hasOwn(row,'name')){
      require(!markers && Array.isArray(row.entry_points) && Array.isArray(row.exit_points) &&
        [...row.entry_points,...row.exit_points].every(point=>tuple(point,2)&&inBounds(point,extents)),'Invalid publisher entry/exit geometry');
      markers={entryPoints:structuredClone(row.entry_points),exitPoints:structuredClone(row.exit_points)};
      continue;
    }
    require(row && typeof row.name==='string' && /^[A-Z0-9]+$/u.test(row.name) && !identities.has(row.name) &&
      matrix(row.rect,2,2) && row.rect.every(point=>inBounds(point,extents)) && row.rect[0].every((value,i)=>value<row.rect[1][i]) &&
      Array.isArray(row.doors) && row.doors.every(point=>tuple(point,2)&&inBounds(point,[...row.rect[0],...row.rect[1]])),'Invalid or duplicate publisher room');
    identities.add(row.name);
    const [[x0,y0],[x1,y1]]=row.rect;
    rooms.push({id:row.name,label:row.name,rect:structuredClone(row.rect),polygon:[[x0,y0],[x1,y0],[x1,y1],[x0,y1]],
      doors:structuredClone(row.doors),geometryProvenance:'PUBLISHER_MANUALLY_AUTHORED_SIMPLIFIED_ROOM_MAP'});
  }
  require(identities.has('HA')&&markers,'Missing publisher HA room or entry/exit geometry');
  return {rooms,...markers};
}

export function buildSpatialModel({roomMap,cameraNodes,scope,sourceRefs,imageUrl}={}){
  require(scope?.datasetId==='citic-mtmc' && scope.revision===PIN && scope.siteId==='CITIC' && scope.sceneId==='HA' &&
    scope.sessionId==='capture3' && scope.coordinateFrame==='citic_publisher_map' && scope.unit==='metre','Incompatible CITIC capture3 scope');
  const cameras=normalizeCameras(roomMap,cameraNodes);
  const {rooms,...markers}=normalizeRooms(roomMap.room_map);
  const {pix_offset}=roomMap.image;
  return immutable({scope:structuredClone(scope),sourceRefs:structuredClone(sourceRefs??{}),cameras,
    map:{imageUrl:imageUrl??null,imageWidth:MAP.width,imageHeight:MAP.height,pixelsPerMetre:MAP.pixelsPerMetre,pixelOffset:[...pix_offset],
      normalYAxis:false,boundsMetres:[...extents],rooms,...markers,geometryProvenance:'PUBLISHER_MANUALLY_AUTHORED_SIMPLIFIED_ROOM_MAP'},
    scientific:{localization:'NOT_EVALUATED',reason:'No independent calibrated image pixel and surveyed world point correspondences were supplied.'},
    registration:{coordinateFrame:scope.coordinateFrame,unit:'metre',imageCoordinateSpace:'ENCODED_FULL_MONO_PIXELS',
      groundPlaneZ:0,groundPlaneMeaning:'PUBLISHER_COMPUTATIONAL_ANNOTATION_PLANE',physicalSynchronization:'UNVERIFIED'}});
}
