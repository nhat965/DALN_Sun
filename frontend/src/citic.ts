import { z } from 'zod';

export type ResearchDataset = 'site03' | 'citic';
const number = z.number().finite();
const count = z.number().int().nonnegative();
const seconds = number.nonnegative();
const xy = z.tuple([number,number]);
const xyz = z.tuple([number,number,number]);
const xyxy = z.tuple([number,number,number,number]);
const cameraId = z.enum(['HallSeg','HallWide']);
const dimensions = {HallSeg:[720,576,512], HallWide:[1280,720,360]} as const;
const trackPattern = /^(HallSeg|HallWide):local-[1-9][0-9]*$/u;
const frame = z.object({
  index:count.max(4093),
  url:z.string().regex(/^\/twin\/citic-media\/(HallSeg|HallWide)\/[0-9]{6}\.jpg$/u),
  displayImage:z.object({width:z.literal(640),height:count,sourceWidth:count,sourceHeight:count,scaleX:number,scaleY:number}),
  boxes:z.array(z.object({trackId:z.string().regex(trackPattern).nullable(),xyxy})).max(100),
});
const camera = z.object({
  id:cameraId,sensor:z.string(),position:xyz,width:count,height:count,
  coveragePolygon:z.array(xy).min(3).max(32),
  calibrationKind:z.enum(['IMAGE_TO_MAP_HOMOGRAPHY','PINHOLE_GROUND_HOMOGRAPHY']),
  registrationStatus:z.literal('PUBLISHER_CALIBRATION'),
  derivedOpticalCenter:xyz.optional(),sourceToOpticalCenterDistanceMetres:seconds.optional(),
  frames:z.array(frame).min(1).max(750),
});
const observation=z.object({frame:count,segment:count,state:z.enum(['OBSERVED','MISSING','TERMINATED']),position:xyz.nullable(),uncertainty:z.literal('UNKNOWN'),mappingStatus:z.string().optional()})
  .refine(value=>(value.state==='OBSERVED')===(value.position!==null));
const windowSchema=z.object({index:count.max(4093),ticks:count});
const timeline=z.object({
  syncStatus:z.literal('UNVERIFIED'),
  timebase:z.object({numerator:z.literal(1),denominator:z.literal(12800)}),
  frames:z.array(windowSchema).min(1).max(750),
});
const room=z.object({id:z.string().regex(/^[A-Z0-9]+$/u),label:z.string(),polygon:z.array(xy).length(4),doors:z.array(xy)});
const metadata=z.object({status:z.literal('AVAILABLE'),schemaVersion:z.literal(1),sourceKind:z.literal('CITIC_CAPTURE3'),
  dataMode:z.literal('PREDICTED'),mode:z.literal('RESEARCH'),provenance:z.literal('real'),units:z.literal('metre'),
  scope:z.object({datasetId:z.literal('citic-mtmc'),revision:z.literal('7b2f3a6e2564f179ef33947bf2ef890d82817b02'),
    siteId:z.literal('CITIC'),sceneId:z.literal('HA'),sessionId:z.literal('capture3'),coordinateFrame:z.literal('citic_publisher_map'),
    classification:z.literal('REAL_NON_RETAIL_RESEARCH'),layoutStatus:z.literal('PUBLISHER_SAME_SITE_FLOORPLAN')}),
  bounds:z.tuple([z.literal(0),z.literal(0),z.literal(30.6),z.literal(16.2)]),
  map:z.object({imageUrl:z.literal('/twin/citic-media/map.png'),imageWidth:z.literal(765),imageHeight:z.literal(405),pixelsPerMetre:z.literal(25),
    normalYAxis:z.literal(false),pixelOffset:z.tuple([z.literal(0),z.literal(0)]),rooms:z.array(room).length(9),
    geometryProvenance:z.literal('PUBLISHER_MANUALLY_AUTHORED_SIMPLIFIED_ROOM_MAP')}),
  cameras:z.array(camera).length(2),timeline,
  tracks:z.array(z.object({id:z.string().regex(trackPattern),cameraId,points:z.array(observation).max(750),identityScope:z.literal('CAMERA_LOCAL_SESSION_ONLY')})).max(2000),
  heatmap:z.object({cellSize:z.literal(.5),cameras:z.array(z.object({id:cameraId,cells:z.array(z.object({x:number,y:number,seconds}))})).length(2)}),
  analytics:z.object({policy:z.literal('CAMERA_LOCAL_OBSERVED_ADJACENT_SPANS_ONLY'),cameras:z.array(z.object({id:cameraId,localTrackCount:count,
    localizedTrackCount:count,peakOccupancy:count,occupancy:z.array(z.object({frame:count,count})).max(750),
    zoneVisits:z.array(z.object({trackId:z.string().regex(trackPattern),zoneId:z.string(),observedSeconds:seconds,censored:z.literal(true)}))})).length(2)}),
  scientific:z.object({localization:z.literal('NOT_EVALUATED'),association:z.literal('NOT_EVALUATED')}),
  source:z.object({license:z.literal('CC-BY-NC-SA-4.0'),attribution:z.string()}),
  limitations:z.array(z.string()),
});
export const citicSchema=z.discriminatedUnion('status',[z.object({status:z.literal('UNAVAILABLE'),schemaVersion:z.literal(1)}),metadata])
  .refine(value=>{
    if(value.status==='UNAVAILABLE')return true;
    const unique=(rows:{id:string}[])=>new Set(rows.map(row=>row.id)).size===rows.length;
    const {cameras,timeline,tracks,analytics,map,heatmap}=value;
    const ids=new Set(tracks.map(track=>track.id));
    const frames=timeline.frames;
    if(!unique(cameras)||!unique(tracks)||!unique(analytics.cameras)||!unique(heatmap.cameras)||!unique(map.rooms)||
      frames.some((f,i)=>f.ticks!==f.index*512||i>0&&f.index!==frames[i-1].index+1))return false;
    const inside=([x,y]:number[])=>x>=0&&x<=30.6&&y>=0&&y<=16.2;
    if(map.rooms.some(room=>[...room.polygon,...room.doors].some(point=>!inside(point))))return false;
    if(tracks.some(t=>!t.id.startsWith(t.cameraId+':')||t.points.some((p,i)=>p.frame<frames[0].index||p.frame>frames[frames.length-1].index||
      i>0&&p.frame<=t.points[i-1].frame||p.position&&(!inside(p.position)||p.position[2]!==0))))return false;
    if(analytics.cameras.some(camera=>camera.occupancy.length!==frames.length||camera.occupancy.some((o,i)=>o.frame!==frames[i].index)||
      camera.zoneVisits.some(v=>!ids.has(v.trackId)||!v.trackId.startsWith(camera.id+':')||!map.rooms.some(r=>r.id===v.zoneId))))return false;
    return cameras.every(c=>{
      const [w,h,displayHeight]=dimensions[c.id];
      return c.width===w&&c.height===h&&c.coveragePolygon.every(inside)&&c.frames.length===frames.length&&
        c.frames.every((f,i)=>f.index===frames[i].index&&f.url===citicFrameUrl(c.id,f.index)&&
          f.displayImage.height===displayHeight&&f.displayImage.sourceWidth===w&&f.displayImage.sourceHeight===h&&
          f.displayImage.scaleX===640/w&&f.displayImage.scaleY===displayHeight/h&&
          f.boxes.every(({xyxy:[x,y,X,Y],trackId})=>x>=0&&y>=0&&X>x&&Y>y&&X<=w&&Y<=h&&
            (trackId===null||ids.has(trackId)&&trackId.startsWith(c.id+':'))));
    });
  },'Invalid CITIC source scope, frame binding or coordinate contract');
export type CITIC= z.infer<typeof citicSchema>;
export type CITICSite = Extract<CITIC,{status:'AVAILABLE'}>;

const sha256 = z.string().regex(/^[a-f0-9]{64}$/u);
const replayCamera = z.object({ id: cameraId, url: z.string(), width: count, height: count, bytes: count.positive(), sha256,
  sourceVideoSha256: sha256, calibrationSha256: sha256 }).refine(camera => {
  const [width, height] = dimensions[camera.id];
  return camera.url === `/twin/citic-video/${camera.id}.mp4` && camera.width === width && camera.height === height;
});
export const citicVideoSchema = z.discriminatedUnion('status', [
  z.object({ schemaVersion: z.literal(1), status: z.literal('UNAVAILABLE') }),
  z.object({ schemaVersion: z.literal(1), status: z.literal('AVAILABLE'), mode: z.literal('RESEARCH'), dataMode: z.literal('PREDICTED'),
    provenance: z.object({ sourceVideo:z.literal('real'), playbackClip:z.literal('reconstructed'), predictions:z.literal('reconstructed') }),
    scope: metadata.shape.scope.pick({ datasetId:true, revision:true, siteId:true, sceneId:true, sessionId:true, coordinateFrame:true }).extend({ unit:z.literal('metre') }),
    manifestSha256: sha256, predictionsSha256: sha256, modelSha256: sha256,
    frameWindow: z.tuple([z.literal(0), z.literal(750)]), cameras: z.array(replayCamera).length(2) }),
]).refine(value => value.status === 'UNAVAILABLE' || new Set(value.cameras.map(camera => camera.id)).size === 2);
export type CITICVideo = Extract<z.infer<typeof citicVideoSchema>, { status: 'AVAILABLE' }>;
export function citicFrameUrl(camera:string,index:number){
  return '/twin/citic-media/'+camera+'/'+String(index).padStart(6,'0')+'.jpg';
}
