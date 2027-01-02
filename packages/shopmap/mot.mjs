// Compatibility bridge for explicit synthetic associations only. Never creates IDs.
import { fuseCompatibleObservations } from '../global_trajectory_fusion/core.mjs';
import { check, unprojectFoot } from './geometry.mjs';
import { isId } from './index.mjs';
import { allowedKeys, matchesScope, validateClock } from './spatial.mjs';

const detectionKeys = ['scope','session_id','frame','camera_id','local_id','global_id','kind','pixel','resolution',
  'image_space','association_status','merge_status','projected','detection','start','previous','box','confidence','reactivated'];

export function projectAssociatedTracks(map, input) {
  const scope = validateClock(map,input);
  const cameras = new Map(map.cameras.map(camera => [camera.camera_id,camera]));
  let count = 0;
  const frames = input.frames.map((row,t) => {
    check(Array.isArray(row) && row.length <= 128 && (count += row.length) <= 100000, 'FRAME_SIZE');
    const groups = new Map(), used = new Set();
    for (const obs of row) {
      check(matchesScope(scope,obs?.scope) && allowedKeys(obs,detectionKeys,scope) &&
        obs.session_id === input.session_id && obs.frame === input.start+t,
        'OBSERVATION_SCOPE');
      const {camera_id:id, local_id:local, global_id:global, kind} = obs;
      check(cameras.has(id) && isId(local) && isId(global) &&
        ['detection','prediction'].includes(kind),'TRACK_SOURCE');
      const key = id+'/'+local;
      const group = groups.get(global) ?? [];
      check(!used.has(key) && !group.some(p => p.camera === id), 'SOURCE_CONFLICT');
      used.add(key);
      const xy = unprojectFoot(cameras.get(id),obs.pixel,obs.resolution,obs.image_space);
      group.push({ camera:id, local, kind, row:{ id:key, position:[...xy,0], valid:true,
        sessionId:input.session_id, globalId:global, frameIndex:obs.frame, coordinateFrame:scope.frame_id,
        unit:scope.measurement_unit, associationStatus:obs.association_status, mergeStatus:obs.merge_status } });
      groups.set(global,group);
    }
    return Array.from(groups, ([id,group]) => {
      const result = fuseCompatibleObservations(group.map(g => g.row));
      const kinds = group.map(g => g.kind);
      return { id, x:result.position[0], y:result.position[1], kind:kinds.includes('prediction') ? 'prediction':'detection',
        sources:group.map(g => [g.camera,g.local]), source_kinds:kinds, spread_m:result.spatialConsistency.max_pairwise_distance ?? 0 };
    });
  });
  return { scope, session_id:input.session_id, start:input.start, clock:input.clock, fps:input.fps, frames };
}
