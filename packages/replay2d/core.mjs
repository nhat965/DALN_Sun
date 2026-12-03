export const REPLAY_VERSION = '1.0.0';
export const REPLAY_MODES = Object.freeze(['PREDICTED', 'GROUND_TRUTH', 'SYNTHETIC']);

export function seconds(timestamp) {
  if (timestamp?.status !== 'AVAILABLE') throw new Error('REPLAY_TIMESTAMP_UNAVAILABLE');
  if (timestamp.timebase) {
    const { numerator, denominator, unit } = timestamp.timebase;
    if (!Number.isSafeInteger(timestamp.ticks) || !Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || numerator < 1 || denominator < 1 || unit !== 'second') throw new Error('REPLAY_TIMEBASE_INVALID');
    return timestamp.ticks * numerator / denominator;
  }
  if (!Number.isFinite(timestamp.seconds) || timestamp.seconds < 0) throw new Error('REPLAY_SECONDS_INVALID');
  return timestamp.seconds;
}

export function makeTimeline(mode, entries) {
  if (!REPLAY_MODES.includes(mode) || !Array.isArray(entries) || !entries.length || entries.length > 10000) throw new Error('REPLAY_TIMELINE_INVALID');
  const domains = new Set(entries.map(x => x.timeline_id));
  const scopes = new Set(entries.map(x => JSON.stringify(x.scope)));
  if (domains.size !== 1 || scopes.size !== 1) throw new Error('REPLAY_TIMELINE_INCOMPATIBLE');
  const frames = [...new Set(entries.map(x => x.frame))].sort((a,b)=>a-b);
  if (frames.some(x => !Number.isSafeInteger(x) || x < 0)) throw new Error('REPLAY_FRAME_INVALID');
  return { mode, timeline_id: entries[0].timeline_id, frames, index: 0 };
}

export function seek(timeline, frame) {
  const index = timeline.frames.indexOf(frame);
  if (index < 0) throw new Error('REPLAY_SEEK_OUT_OF_DOMAIN');
  return { ...timeline, index };
}

export function step(timeline, delta) {
  if (!Number.isInteger(delta)) throw new Error('REPLAY_STEP_INVALID');
  return { ...timeline, index: Math.max(0, Math.min(timeline.frames.length - 1, timeline.index + delta)) };
}

export function switchMode(bundle, mode) {
  if (!REPLAY_MODES.includes(mode) || !bundle?.modes?.[mode] || bundle.modes[mode].mode !== mode) throw new Error('REPLAY_MODE_INVALID');
  return { mode, timeline: makeTimeline(mode, bundle.modes[mode].timeline), selected: null };
}

export function cameraTransform(imageWidth, imageHeight, viewportWidth, viewportHeight) {
  if ([imageWidth,imageHeight,viewportWidth,viewportHeight].some(x=>!Number.isFinite(x)||x<=0)) throw new Error('REPLAY_DIMENSION_INVALID');
  const scale = Math.min(viewportWidth/imageWidth, viewportHeight/imageHeight);
  return { scale, offsetX:(viewportWidth-imageWidth*scale)/2, offsetY:(viewportHeight-imageHeight*scale)/2 };
}

export function scaleBox(box, transform, imageWidth, imageHeight) {
  if (box?.format !== 'XYXY' || box.coordinate_space !== 'SENSOR_REGION_DISTORTED_PIXELS' || box.image_width !== imageWidth || box.image_height !== imageHeight || !Array.isArray(box.values) || box.values.length !== 4) throw new Error('REPLAY_BOX_INVALID');
  const [x0,y0,x1,y1] = box.values;
  if (![x0,y0,x1,y1].every(Number.isFinite) || x0<0 || y0<0 || x1<=x0 || y1<=y0 || x1>imageWidth || y1>imageHeight) throw new Error('REPLAY_BOX_INVALID');
  return { x:transform.offsetX+x0*transform.scale, y:transform.offsetY+y0*transform.scale, width:(x1-x0)*transform.scale, height:(y1-y0)*transform.scale };
}

export function worldTransform(bounds, width, height, padding=32) {
  const [xmin,xmax,ymin,ymax]=bounds;
  if (![xmin,xmax,ymin,ymax,width,height,padding].every(Number.isFinite) || xmin>=xmax || ymin>=ymax || width<=padding*2 || height<=padding*2) throw new Error('REPLAY_WORLD_BOUNDS_INVALID');
  const scale=Math.min((width-padding*2)/(xmax-xmin),(height-padding*2)/(ymax-ymin));
  return { x:x=>(x-xmin)*scale+padding, y:y=>height-padding-(y-ymin)*scale, scale };
}

export function pathSegments(points, position='original') {
  if (!['original','smoothed'].includes(position)) throw new Error('REPLAY_POSITION_KIND_INVALID');
  const groups=[]; let current=[]; let key=null; let previousFrame=-1;
  for (const p of points) {
    const value=position==='original'?p.position:p.smoothed;
    const nextKey=`${p.id}|${p.segment}|${p.camera}`;
    if (!value || p.observation_state!=='OBSERVED' || p.lifecycle_state==='TERMINATED' || !Array.isArray(value) || value.length<2 || !value.slice(0,2).every(Number.isFinite)) { if(current.length) groups.push(current); current=[]; key=null; previousFrame=-1; continue; }
    if (nextKey!==key || p.frame!==previousFrame+1) { if(current.length) groups.push(current); current=[]; }
    current.push(p); key=nextKey; previousFrame=p.frame;
  }
  if(current.length) groups.push(current);
  return groups;
}

export function assertModeRows(mode, rows) {
  if (!REPLAY_MODES.includes(mode) || !Array.isArray(rows) || rows.length>100000) throw new Error('REPLAY_RECORD_LIMIT');
  for(const row of rows) if(row.mode!==mode || (mode==='SYNTHETIC' && row.provenance!=='SYNTHETIC') || (mode!=='SYNTHETIC' && row.provenance!=='REAL')) throw new Error('REPLAY_MODE_MIXING');
  return rows;
}
