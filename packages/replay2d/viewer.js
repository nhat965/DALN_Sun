(()=>{'use strict';
const bundle=globalThis.REPLAY_DATA;const NS='http://www.w3.org/2000/svg';
const playbackHz = 15;
const timestampLabels = new Map([
 ['PRESENTATION_TIMESTAMP', 'source PTS'],
 ['CONTAINER_TIMESTAMP', 'container timestamp'],
 ['DATASET_TIMESTAMP', 'dataset timestamp'],
 ['VERIFIED_PHYSICAL_TIMESTAMP', 'verified physical timestamp'],
 ['PUBLISHER_FRAME_DURATION_DERIVED', 'nominal, publisher frame duration'],
 ['NOMINAL_FRAME_DERIVED', 'nominal, frame cadence'],
 ['SYNTHETIC', 'synthetic fixture'],
]);
const el=id=>document.getElementById(id);const state={mode:'PREDICTED',frame:0,selected:null,playing:false,timer:null};
const data=()=>bundle.modes[state.mode];const svg=(tag,attrs={})=>{const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));return n};
const text=(parent,value,tag='span')=>{const n=document.createElement(tag);n.textContent=String(value);parent.append(n);return n};
function clear(node){node.replaceChildren()}
function color(){return state.mode==='PREDICTED'?'#79c9ff':state.mode==='GROUND_TRUTH'?'#f7bd88':'#d7a6ff'}
function formatNumber(value, digits, suffix = '') {
 if (!Number.isFinite(value)) return 'unavailable';
 return (digits === undefined ? String(value) : value.toFixed(digits)) + suffix;
}
function hasPosition(position) {
 return Array.isArray(position) && Number.isFinite(position[0]) && Number.isFinite(position[1]);
}
function formatPosition(position) {
 if (!hasPosition(position)) return 'unavailable';
 return `${formatNumber(position[0], 4)}, ${formatNumber(position[1], 4)} m`;
}
function timestampLabel(point) {
 return point.timestamp?.status === 'AVAILABLE' && Number.isFinite(point.seconds)
  ? timestampLabels.get(point.timestamp.source)
  : undefined;
}
function sourceTime(points, label = 'Source time') {
 const timed = points.filter(timestampLabel);
 const values = new Set(timed.map(point => point.seconds));
 if (values.size > 1) return `${label}: ambiguous (conflicting timestamps)`;
 if (values.size === 1) {
  const labels = [...new Set(timed.map(timestampLabel))];
  return `${label}: ${formatNumber(timed[0].seconds, 6, ' s')} (${labels.join(' / ')})`;
 }
 const statuses = [...new Set(points.map(point => point.timestamp?.status)
  .filter(status => status && status !== 'AVAILABLE'))];
 return `${label}: unavailable${statuses.length ? ` (${statuses.join(' / ')})` : ''}`;
}
function playbackTime() {
 return `Playback time: ${formatNumber(state.frame / playbackHz, 6, ' s')} (nominal ${playbackHz} Hz)`;
}
function switchMode(mode){if(!bundle.modes[mode]||bundle.modes[mode].mode!==mode)throw Error('REPLAY_MODE_INVALID');pause();state.mode=mode;state.frame=0;state.selected=null;el('seek').max=data().timeline.length-1;el('seek').value=0;render()}
function step(delta){state.frame=Math.max(0,Math.min(data().timeline.length-1,state.frame+delta));render()}
function pause(){state.playing=false;clearInterval(state.timer);state.timer=null;el('play').textContent='Play'}
function play(){if(state.playing){pause();return}state.playing=true;el('play').textContent='Pause';const speed=Number(el('speed').value);state.timer=setInterval(()=>{if(state.frame>=data().timeline.length-1){pause();return}step(1)},1000/(playbackHz*speed))}
function loadFootage(view, status, camera, frame, mode) {
 const footage = bundle.frame_assets?.status;
 if (mode === 'SYNTHETIC') {
  status.textContent='Footage unavailable (synthetic trajectory fixture)';
  return;
 }
 if (footage !== 'AVAILABLE') {
  status.textContent=`Footage unavailable${footage ? ` (${footage})` : ''}`;
  return;
 }

 status.textContent='Footage loading…';
 const image = svg('image', {
  x: 0, y: 0, width: 896, height: 672, preserveAspectRatio: 'xMidYMid meet', visibility: 'hidden',
 });
 // An old request can finish after leaving and returning to the same frame.
 const isCurrent = () => image.isConnected && state.mode === mode && state.frame === frame;
 image.addEventListener('load', () => {
  if (!isCurrent()) return;
  image.removeAttribute('visibility');
  status.textContent='Footage available';
  status.classList.remove('unavailable');
 }, { once: true });
 image.addEventListener('error', () => {
  if (!isCurrent()) return;
  image.remove();
  status.textContent=`Footage failed to load for ${camera}, frame ${frame}`;
 }, { once: true });
 view.prepend(image);
 image.setAttribute('href', `frames/${camera}/frame-${String(frame + 1).padStart(6, '0')}.jpg`);
}
function renderOverlays(view, camera, frame) {
 const atFrame = row => row.camera === camera && row.frame === frame;
 const tracks = data().tracks.filter(atFrame);
 const rows = tracks.length ? tracks : data().detections.filter(atFrame);
 let visible = false;
 for (const row of rows) {
  const box = row.box;
  if (box?.coordinate_space !== 'SENSOR_REGION_DISTORTED_PIXELS' ||
      box.image_width !== 896 || box.image_height !== 672 || !Array.isArray(box.values)) continue;
  const [x0, y0, x1, y1] = box.values;
  if (![x0, y0, x1, y1].every(Number.isFinite)) continue;
  const observed = row.observation_status === 'OBSERVED';
  view.append(svg('rect', {
   x: x0, y: y0, width: x1 - x0, height: y1 - y0, fill: 'none',
   stroke: tracks.length ? (observed ? '#78e1cc' : '#ffd47e') : '#79c9ff',
   'stroke-width': tracks.length ? 3 : 2,
   'stroke-dasharray': tracks.length && !observed ? '8 5' : 'none',
  }));
  visible = true;
  if (!tracks.length) continue;
  const label = svg('text', { x: x0, y: Math.max(16, y0 - 5) });
  label.textContent=`Local ${row.local_track_id}${row.global_id ? ` · Global ${row.global_id.split(':').at(-1)}` : ''} · ${row.observation_status}`;
  view.append(label);
  if (hasPosition(row.footpoint)) {
   view.append(svg('circle', { cx: row.footpoint[0], cy: row.footpoint[1], r: 4, fill: '#ffd47e', stroke: '#08151c', 'stroke-width': 2 }));
  }
 }
 return visible;
}
let cameraFrameKey;
function renderCameras() {
 const { mode, frame } = state;
 const key = `${mode}:${frame}`;
 if (key === cameraFrameKey) return;
 cameraFrameKey = key;
 const host = el('cameras');
 clear(host);
 const synthetic = mode === 'SYNTHETIC';
 const cameras = synthetic ? ['synthetic-camera'] : ['C0001055_v4', 'C0001056_v2'];
 for (const camera of cameras) {
  const section = document.createElement('section');
  section.className = 'panel';
  text(section, `${camera} · ${synthetic ? 'SYNTHETIC' : 'sensor0'} · frame ${frame}`, 'h2');
  const view = svg('svg', { viewBox: '0 0 896 672', class: 'camera-viewport', role: 'img', 'aria-label': `${camera} frame ${frame}` });
  section.append(view);
  const status = text(section, '', 'p');
  status.className = 'camera-footage unavailable';
  let overlay = 'Overlay unavailable (synthetic trajectory fixture)';
  if (mode === 'PREDICTED') {
   overlay = renderOverlays(view, camera, frame)
    ? 'Overlay available · green observed, amber motion-predicted, blue detections'
    : 'Overlay unavailable (no saved image boxes for this camera and frame)';
  } else if (mode === 'GROUND_TRUTH') {
   overlay = 'Overlay unavailable (publisher floor tracks have no image-space boxes or camera identity correspondence)';
   const reason = data().availability?.camera_boxes;
   if (reason && reason !== 'AVAILABLE') overlay += ` · ${reason}`;
  }
  text(section, overlay, 'p').className = 'label camera-overlay';
  host.append(section);
  loadFootage(view, status, camera, frame, mode);
 }
}
function worldTransform(){const positions=data().points.filter(p=>hasPosition(p.position)).map(p=>p.position);if(state.mode==='SYNTHETIC')for(const z of data().zones)positions.push(...z.polygon);let xs=positions.map(p=>p[0]),ys=positions.map(p=>p[1]);let xmin=Math.floor(Math.min(...xs)-1),xmax=Math.ceil(Math.max(...xs)+1),ymin=Math.floor(Math.min(...ys)-1),ymax=Math.ceil(Math.max(...ys)+1);const scale=Math.min(740/(xmax-xmin),410/(ymax-ymin));return {x:v=>40+(v-xmin)*scale,y:v=>430-(v-ymin)*scale,xmin,xmax,ymin,ymax}}
function renderWorld(){const root=el('world');clear(root);const t=worldTransform();for(let x=t.xmin;x<=t.xmax;x++){const sx=t.x(x);root.append(svg('line',{x1:sx,y1:20,x2:sx,y2:440,class:'grid'}));const label=svg('text',{x:sx,y:467,'text-anchor':'middle'});label.textContent=String(x);root.append(label)}for(let y=t.ymin;y<=t.ymax;y++){const sy=t.y(y);root.append(svg('line',{x1:30,y1:sy,x2:780,y2:sy,class:'grid'}));const label=svg('text',{x:4,y:sy,'dominant-baseline':'middle'});label.textContent=String(y);root.append(label)}const axis=svg('text',{x:780,y:493,'text-anchor':'end'});axis.textContent='x / y · metres';root.append(axis);
 if(state.mode==='SYNTHETIC')for(const zone of data().zones){root.append(svg('polygon',{points:zone.polygon.map(p=>`${t.x(p[0])},${t.y(p[1])}`).join(' '),fill:'#d7a6ff22',stroke:'#d7a6ff','stroke-width':2}));const label=svg('text',{x:t.x(zone.polygon[0][0])+5,y:t.y(zone.polygon[0][1])-5});label.textContent=`${zone.id} · SYNTHETIC`;root.append(label)}
 const visible=data().points.filter(p=>p.frame<=state.frame);const ids=[...new Set(visible.map(p=>p.id))];for(const id of ids){const ordered=visible.filter(p=>p.id===id).sort((a,b)=>a.frame-b.frame);for(const kind of (state.mode==='PREDICTED'?['position','smoothed']:['position'])){let segment=[],last=null;const flush=()=>{if(segment.length>1)root.append(svg('polyline',{points:segment.map(p=>`${t.x(p[0])},${t.y(p[1])}`).join(' '),fill:'none',stroke:kind==='smoothed'?'#ffd47e':color(),'stroke-width':state.selected===id?3.5:2,opacity:kind==='smoothed'?.75:.8,'stroke-dasharray':kind==='smoothed'?'7 5':'none'}));segment=[]};for(const p of ordered){const value=p[kind];if(!hasPosition(value)||p.observation_state!=='OBSERVED'||p.lifecycle_state==='TERMINATED'||(last&&(p.segment!==last.segment||p.frame!==last.frame+1))){flush()}if(hasPosition(value)&&p.observation_state==='OBSERVED'&&p.lifecycle_state!=='TERMINATED')segment.push(value);last=p}flush()}
 const now=ordered.find(p=>p.frame===state.frame);if(hasPosition(now?.position)&&now.observation_state==='OBSERVED'){root.append(svg('circle',{cx:t.x(now.position[0]),cy:t.y(now.position[1]),r:state.selected===id?6:4,fill:color(),stroke:'#08151c','stroke-width':2}));const label=svg('text',{x:t.x(now.position[0])+7,y:t.y(now.position[1])-7});label.textContent=id.replace(/^.*:/,'');root.append(label)}else if(now){const prev=ordered.filter(p=>p.frame<state.frame&&hasPosition(p.position)).at(-1);if(prev){const x=t.x(prev.position[0]);const onRight=x>400;const mark=svg('text',{x:x+(onRight?-7:7),y:t.y(prev.position[1])+25,'text-anchor':onRight?'end':'start'});mark.textContent=`${id.replace(/^.*:/,'')} · missing position${now.lifecycle_state==='TERMINATED'?' / terminated':''}`;root.append(mark)}}}
 const legend=el('legend');clear(legend);for(const s of [state.mode+' · '+data().provenance,'Original positions · observed only',...(state.mode==='PREDICTED'?['Dashed amber: derived smoothing, accuracy NOT_EVALUATED']:[]),'Missing evidence ≠ confirmed absence','Grid only · no CAD']){const n=text(legend,s);n.className='badge '+(state.mode==='PREDICTED'?'pred':state.mode==='GROUND_TRUTH'?'gt':'syn')}
}
function renderTrack(framePoints, frameSourceTime) {
 const list = el('tracks');
 clear(list);
 for (const id of new Set(data().points.map(point => point.id))) {
  const button = text(list, id, 'button');
  button.setAttribute('aria-pressed', String(state.selected === id));
  button.onclick = () => { state.selected = id; render(); };
 }
 const detail = el('detail');
 clear(detail);
 if (!state.selected) {
  text(detail, 'Choose a mode-scoped track to inspect.', 'p').className = 'empty';
  return;
 }

 const point = framePoints.find(point => point.id === state.selected);
 text(detail, `ID: ${state.selected}`, 'p');
 text(detail, `Mode: ${state.mode} · provenance: ${data().provenance}`, 'p');
 text(detail, `Frame ${state.frame}${point ? ` · ${point.camera ?? 'publisher floor track'}` : ''}`, 'p');
 text(detail, playbackTime(), 'p');
 text(detail, frameSourceTime, 'p');
 if (point) {
  if (!timestampLabel(point) && sourceTime([point]) !== frameSourceTime) {
   text(detail, sourceTime([point], 'Observation source time'), 'p');
  }
  text(detail, `${point.observation_state} / ${point.lifecycle_state}${point.missing_reason ? ` · ${point.missing_reason}` : ''}`, 'p');
  text(detail, `Original: ${formatPosition(point.position)}`, 'p');
  if (point.smoothed != null) text(detail, `Smoothed derived: ${formatPosition(point.smoothed)}`, 'p');
  if (point.record_ref) text(detail, `Source: ${point.record_ref}`, 'p');
 } else {
  text(detail, 'No observation at this source frame. This does not prove absence.', 'p').className = 'empty';
 }
 const feature = data().features?.find(item => item.id === state.selected);
 if (feature) {
  const coverage = Number.isFinite(feature.coverage) ? feature.coverage * 100 : undefined;
  const distance = formatNumber(feature.metres, 6, ' m');
  const duration = formatNumber(feature.seconds, 6, ' s');
  const speed = formatNumber(feature.speed, 3, ' m/s');
  text(detail, `Saved path feature: ${distance} / ${duration} · mean ${speed} · coverage ${formatNumber(coverage, 1, '%')}`, 'p');
 }
}
function renderAnalytics() {
 const root = el('analytics');
 clear(root);
 const { summary, availability } = data();
 if (state.mode === 'PREDICTED') {
  const metrics = [
   ['Path features', summary?.path_features],
   ['Temporal features', summary?.temporal_features],
   ['Per-camera occupancy observation groups', summary?.per_camera_occupancy_groups],
   ['Observed path (saved features)', summary?.observed_path_metres, 6, ' m'],
   ['Observed interval duration', summary?.observed_duration_seconds, 6, ' s'],
   ['Observed intervals', summary?.observed_intervals],
   ['Anonymous singleton IDs', summary?.anonymous_singleton_ids],
   ['Accepted cross-camera links', summary?.accepted_cross_camera_links],
   ['Ambiguous candidates', summary?.ambiguous_candidates],
  ];
  for (const [label, value, digits, suffix] of metrics) {
   const metric = document.createElement('div');
   metric.className = 'metric';
   text(metric, label, 'span').className = 'label';
   text(metric, formatNumber(value, digits, suffix), 'strong');
   root.append(metric);
  }
 } else {
  const note = state.mode === 'GROUND_TRUTH'
   ? `Publisher floor-track points in frames [0,100): ${formatNumber(summary?.publisher_floor_track_points)}. No predicted identity correspondence or image boxes.`
   : 'SYNTHETIC trajectory and zone fixture. These are not Site03 observations.';
  text(root, note, 'p').className = 'unavailable';
 }
 if (state.mode !== 'SYNTHETIC') {
  for (const [name, status] of Object.entries(availability ?? {})) {
   if (status === 'AVAILABLE') continue;
   text(root, `${name}: ${status ?? 'unavailable'}`, 'p').className = 'unavailable';
  }
 }
}
function renderSources(){const root=el('sources');clear(root);const d=data();text(root,`${state.mode} · ${d.provenance} · ${d.scope.site_id}/${d.scope.scene_id}/${d.scope.session_id}`,'p');text(root,`Timeline: ${d.timeline[0].timeline_id}; mode switch resets to frame 0.`,'p');if(state.mode==='PREDICTED'){for(const [k,v] of Object.entries(bundle.source_evidence ?? {}))text(root,`${k}: ${v}`,'p')}else if(state.mode==='GROUND_TRUTH')text(root,'P1-10 authorized normalized publisher Ground Truth. Publisher IDs are separate from predicted Global IDs.','p');else text(root,'P2-05 deterministic synthetic fixture. Zone geometry is synthetic only.','p');text(root,'Physical synchronization UNVERIFIED; scientific evaluation NOT_EVALUATED.','p')}
function render() {
 const lastFrame = data().timeline.length - 1;
 const framePoints = data().points.filter(point => point.frame === state.frame);
 const frameSourceTime = sourceTime(framePoints);
 el('seek').value = state.frame;
 el('back').disabled = state.frame === 0;
 el('next').disabled = state.frame === lastFrame;
 el('readout').textContent=`Frame ${state.frame} / ${lastFrame} · ${state.mode}`;
 el('playback-time').textContent=playbackTime();
 el('source-time').textContent=frameSourceTime;
 renderCameras();
 renderWorld();
 renderTrack(framePoints, frameSourceTime);
 renderAnalytics();
 renderSources();
}
el('mode').onchange=e=>switchMode(e.target.value);el('seek').oninput=e=>{state.frame=Number(e.target.value);render()};el('back').onclick=()=>step(-1);el('next').onclick=()=>step(1);el('play').onclick=play;el('speed').onchange=()=>{if(state.playing){pause();play()}};document.addEventListener('keydown',e=>{if(e.target.matches('input,select,button'))return;if(e.key==='ArrowRight')step(1);if(e.key==='ArrowLeft')step(-1);if(e.key===' '){e.preventDefault();play()}});render();
})();
