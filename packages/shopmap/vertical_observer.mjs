import {check, finite} from './geometry.mjs';
import {scopeOf} from './index.mjs';
import {observe} from './spatial.mjs';
import {verticalVisibility} from './vertical_visibility.mjs';

/**
 * M07 · Bản đồ từ importScene và phiên XY synthetic cùng phạm vi.
 * Bật bằng {vertical:true, height} với chiều cao giả định tính bằng mét.
 * vertical.notes[t][i] đi cùng notes[t][i], kể cả khi các góc nhìn bất đồng.
 */
export function observeWithVertical(map, session, options = {}) {
  const {enabled = true, route, nearMetres} = options;
  check(typeof enabled === 'boolean', 'ENABLED');
  // observe kiểm tra toàn phiên (validateClock, nguồn và ngân sách) trước M05.
  // Chế độ disabled chỉ chuyển tiếp frames, không cho phép đọc hình học.
  const report = observe(map, session, {enabled,route,nearMetres});
  if (report.mode !== 'observe') return report;
  const {vertical = false} = options;
  if (vertical === false) return report;
  check(vertical === true, 'VERTICAL_ENABLED');
  const {height} = options;
  check(finite(height) && height > 0, 'VERTICAL_HEIGHT');

  // M05 dùng cả trục Z và raster hiệu chỉnh, ngoài khóa mặt sàn của phiên.
  const {axes, ground_z, frame_id} = map.coordinate_system;
  check(axes === 'X_RIGHT_Y_BACK_Z_UP' && ground_z === 0 &&
    frame_id === 'shopmap:' + map.map_version && map.measurement_unit === 'm', 'COORDINATES');
  for (const {camera_parameters: params} of map.cameras) {
    check(params.image_space === 'shopmap_input' && params.distortion_parameters === null, 'IMAGE_SPACE');
  }

  const ray = {enabled:true, height};
  const notes = report.notes.map((row,t) => row.map(({id,frame},i) => {
    const {x,y,kind} = report.frames[t][i];
    const xy = [x,y], visibility = {};
    for (const {camera_id} of map.cameras) {
      visibility[camera_id] = verticalVisibility(map, camera_id, xy, ray);
    }
    return {id, frame, kind:kind ?? 'unknown', visibility};
  }));
  const {session_id,clock,start,fps} = session;
  return {...report, vertical:{scope:scopeOf(map), session_id, clock, start, fps, height_m:height, notes}};
}
