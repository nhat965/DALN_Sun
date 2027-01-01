// Static diagnostics for pre-associated synthetic points. No association or tracking.
import { check, finite, projectFloor, vector } from './geometry.mjs';
import { compatibleFields, isId, requireSyntheticMap, scopeOf } from './index.mjs';

const inside = ({ floor_geometry: {width, depth} }, [x,y]) => x >= 0 && y >= 0 && x <= width && y <= depth;

// Open interiors. A ray touching just a face or corner does not enter the volume.
export function enters(a, b, lo, hi) {
  let start = 0, end = 1;
  for (let axis=0; axis<a.length; axis++) {
    const origin = a[axis], delta = b[axis] - origin;
    if (delta === 0) {
      if (origin <= lo[axis] || origin >= hi[axis]) return false;
    } else {
      const left = (lo[axis]-origin)/delta, right = (hi[axis]-origin)/delta;
      start = Math.max(start, Math.min(left, right));
      end = Math.min(end, Math.max(left, right));
      if (end-start <= 8*Number.EPSILON) return false;
    }
  }
  return true;
}
export function barriers(map, a, b=a) {
  check(vector(a,2) && vector(b,2), 'XY');
  return map.obstacles.filter(({rect}) => enters(a,b,rect,rect.slice(2))).map(o => o.id);
}

// Legacy two-ray diagnostic. M05 instead clips the full column against the raster.
export function visibility(map, cameraId, point, height=1.5) {
  const camera = map.cameras.find(c => c.camera_id === cameraId);
  check(camera && vector(point,2) && finite(height) && height > 0, 'RAY');
  if (!inside(map,point)) return 'unknown';
  if (!projectFloor(camera, point)) return 'outside_fov';
  const start = camera.camera_parameters.center;
  const hidden = z => map.obstacles.some(({rect:[x,y,X,Y],height:h}) =>
    enters(start, [...point,z], [x,y,0], [X,Y,h]));
  if (!hidden(0)) return 'visible_candidate';
  return hidden(height) ? 'occluded_candidate' : 'feet_hidden';
}

const distance = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1]);

// Numerical separation prevents a route along a closed seam. It is not physical clearance.
export function estimateRoute(map,a,b) {
  requireSyntheticMap(map);
  check(vector(a,2) && vector(b,2), 'XY');
  return routeOnCheckedMap(map,a,b);
}
function routeOnCheckedMap(map,a,b) {
  if (map.obstacles.length > 40) return null;
  const e = 1e-7;
  const boxes = map.obstacles.map(({rect:[x,y,X,Y]}) => [[x-e,y-e],[X+e,Y+e]]);
  const clear = (p,q=p) => !boxes.some(([lo,hi]) => enters(p,q,lo,hi));
  const valid = p => inside(map,p) && clear(p);
  if (!valid(a) || !valid(b)) return null;
  if (clear(a,b)) return [a,b];
  const corners = boxes.flatMap(([[x,y],[X,Y]]) => [[x,y],[x,Y],[X,y],[X,Y]]);
  const points = [a,b,...corners.filter(valid)];
  const open = new Set(points.keys()), costs = points.map(() => Infinity), prior = [];
  costs[0] = 0;
  while (open.size) {
    let current = -1;
    for (const i of open) if (current < 0 || costs[i] < costs[current]) current = i;
    if (!finite(costs[current])) break;
    if (current === 1) {
      const path = [];
      for (let i=1; i !== undefined; i=prior[i]) path.push(points[i]);
      return path.reverse();
    }
    open.delete(current);
    for (const i of open) {
      const cost = costs[current]+distance(points[current],points[i]);
      if (cost < costs[i] && clear(points[current],points[i])) {
        prior[i] = current;
        costs[i] = cost;
      }
    }
  }
  return null;
}

export function matchesScope(expected, actual) {
  return actual && Object.keys(expected).length === Object.keys(actual).length &&
    Object.keys(expected).every(key => Object.hasOwn(actual,key) && actual[key] === expected[key]);
}

const sessionKeys = ['scope','session_id','clock','start','fps','frames'];
const pointKeys = ['scope','session_id','frame','id','x','y','sources','kind','source_kinds','spread_m'];
export function allowedKeys(value, keys, scope) {
  return compatibleFields(value,scope) && Object.keys(value).every(k => keys.includes(k) || Object.hasOwn(scope,k));
}

export function validateClock(map, session) {
  requireSyntheticMap(map);
  const scope = scopeOf(map);
  check(matchesScope(scope, session?.scope) && allowedKeys(session,sessionKeys,scope),'SCOPE_MISMATCH');
  check(isId(session.session_id) && session.clock === 'frame_index' &&
    Number.isSafeInteger(session.start) && session.start >= 0 && session.start < Number.MAX_SAFE_INTEGER-20000 &&
    finite(session.fps) && session.fps > 0 && session.fps <= 1000 &&
    Array.isArray(session.frames) && session.frames.length <= 20000, 'SESSION_CLOCK');
  return scope;
}

function validatePoints(map, session, scope) {
  const cameras = new Set(map.cameras.map(c => c.camera_id));
  const cost = cameras.size * Math.max(1,map.obstacles.length);
  let total = 0;
  for (const [t,row] of session.frames.entries()) {
    check(Array.isArray(row) && row.length <= 128 && (total += row.length) <= 100000 && total*cost <= 3000000,'FRAME_SIZE');
    const seen = new Set();
    for (const p of row) {
      check(isId(p?.id) && !seen.has(p.id) && [p.x,p.y].every(v => finite(v) && Math.abs(v)<=1e6), 'TRACK_POINT');
      check(allowedKeys(p,pointKeys,scope) && (!Object.hasOwn(p,'scope') || matchesScope(scope,p.scope)) &&
        compatibleFields(p,{session_id:session.session_id,frame:session.start+t}), 'OBSERVATION_SCOPE');
      seen.add(p.id);
      check(Array.isArray(p.sources) && p.sources.length > 0 && p.sources.length <= 64 && p.sources.every(pair =>
        Array.isArray(pair) && pair.length === 2 && cameras.has(pair[0]) && isId(pair[1])), 'TRACK_SOURCE');
      const valid = v => v === 'prediction' || v === 'detection';
      check((p.kind === undefined || valid(p.kind)) &&
        (p.source_kinds === undefined || (Array.isArray(p.source_kinds) && p.source_kinds.every(valid) &&
        p.source_kinds.length === p.sources.length && p.kind === (p.source_kinds.includes('prediction')
          ? 'prediction' : 'detection'))), 'TRACK_ORIGIN');
      check(p.spread_m === undefined || (finite(p.spread_m) && p.spread_m >= 0), 'TRACK_SPREAD');
    }
  }
}

export function observe(map, session, { enabled=true, route=false, nearMetres=0.25 }={}) {
  check(typeof enabled === 'boolean', 'ENABLED');
  if (!enabled) return { mode: 'disabled', frames: session.frames, notes: [] };
  const scope = validateClock(map,session);
  check(typeof route === 'boolean' && finite(nearMetres) && nearMetres >= 0, 'OPTIONS');
  validatePoints(map,session,scope);
  const previous = new Map(), cameras = map.cameras.map(c => c.camera_id);
  let routeBudget = 2000000;
  const notes = session.frames.map((row,t) => {
    const refs = new Map();
    for (const p of row) for (const pair of p.sources) {
      const key = pair.join('/');
      refs.set(key,(refs.get(key) ?? 0)+1);
    }
    return row.map(p => {
      const xy = [p.x,p.y], flags = [], old = previous.get(p.id);
      const sight = Object.fromEntries(cameras.map(id => [id,visibility(map,id,xy)]));
      const note = { id:p.id, frame:session.start+t, flags, barriers:barriers(map,xy), visibility:sight,
        unobserved:cameras.filter(c => sight[c] === 'visible_candidate' && !p.sources.some(([id]) => id === c)), route:null };
      if (!inside(map,xy)) flags.push('outside_floor');
      if (note.barriers.length) flags.push('inside_obstacle');
      if (p.kind === 'prediction') flags.push('prediction');
      if (new Set(p.sources.map(s => s[0])).size < p.sources.length) flags.push('camera_conflict');
      if (p.sources.some(s => refs.get(s.join('/')) > 1)) flags.push('source_conflict');
      if (row.some(q => q !== p && distance(xy,[q.x,q.y]) <= nearMetres)) flags.push('nearby');
      if (old) {
        note.gap_frames = t-old.t-1;
        if (note.gap_frames) flags.push('reappeared');
        const blocked = barriers(map,old.xy,xy);
        if (blocked.length) {
          flags.push('crosses_obstacle');
          if (route && (routeBudget -= 16*map.obstacles.length**3) >= 0) note.route = routeOnCheckedMap(map,old.xy,xy);
        }
      }
      previous.set(p.id,{xy,t});
      return note;
    });
  });
  return { mode:'observe', frames:session.frames, notes };
}
