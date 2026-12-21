import {check, dot, finite} from './geometry.mjs';

// Bù làm tròn khi so hai tham số tia trong [0,1] hoặc hai cao độ cùng thang đo.
const ROUNDOFF = 4*Number.EPSILON;

// K E [x,y,z,1] = [u,v,d] + z [du,dv,dd]. Cắt đoạn trước khi chia cho d.
function frameInterval({K,E,resolution:[w,h]}, [x,y], height) {
  const foot = [x,y,0,1];
  const origin = E.map(row => dot(row,foot));
  const vertical = E.map(row => row[2]);
  const [u,v,d] = K.map(row => dot(row,origin));
  const [du,dv,dd] = K.map(row => dot(row,vertical));
  let low = 0, high = height, footInFrame = true;
  // Mỗi hàng đòi b + a*z >= 0 (hoặc > 0). Cạnh phải và dưới bị loại.
  for (const [b,a,strict] of [
    [d,dd,true], [u,du,false], [v,dv,false],
    [w*d-u,w*dd-du,true], [h*d-v,h*dd-dv,true],
  ]) {
    const includesFoot = strict ? b > 0 : b >= 0;
    if (!includesFoot) footInFrame = false;
    if (a > 0) low = Math.max(low,-b/a);
    else if (a < 0) high = Math.min(high,-b/a);
    else if (!includesFoot) return {low:0,high:0,footInFrame:false};
  }
  return {low,high,footInFrame};
}

function shadowLimit(center, point, {rect,height}, top) {
  // Giao phần trong của hộp XY với đoạn camera → đích, 0 < t < 1.
  let enter = 0, exit = 1, enterError = 0, exitError = 0;
  for (let i=0; i<2; i++) {
    const delta = point[i]-center[i];
    if (delta === 0) {
      if (center[i] <= rect[i] || center[i] >= rect[i+2]) return 0;
      continue;
    }
    const a = (rect[i]-center[i])/delta, b = (rect[i+2]-center[i])/delta;
    // Sai số của tham số t tăng khi tia gần song song một mặt hộp.
    // Chỉ tính hai mặt thực sự giới hạn đoạn, tránh phóng đại dung sai
    // do một trục gần song song nhưng nằm sâu bên trong hộp.
    const error = ROUNDOFF*Math.max(Math.abs(center[i]), Math.abs(point[i]))/Math.abs(delta);
    if (Math.min(a,b)>enter) {
      enter=Math.min(a,b);
      enterError=error;
    }
    if (Math.max(a,b)<exit) {
      exit=Math.max(a,b);
      exitError=error;
    }
    if (exit-enter <= ROUNDOFF+enterError+exitError) return 0;
  }

  // Tia luôn ở trên sàn khi t < 1. Nó xuyên hộp khi c*(1-t) + z*t < height.
  // Cận trên của z tăng theo t nếu nóc thấp hơn camera, giảm nếu cao hơn.
  const c = center[2];
  if (height === c) return c;
  const t = height > c ? enter : exit;
  // So hai đầu trước khi chia. Chỉ bù làm tròn của phép tính t và nội suy Z.
  const roundoff = ROUNDOFF*Math.max(c,height);
  // Infinity biểu thị che hết tới top, kể cả khi camera ở trong hộp (t=0).
  if (height < c && height <= c*(1-t)+roundoff) return 0;
  if (height >= c+(top-c)*t-roundoff) return Infinity;
  return c + (height-c)/t;
}

/**
 * M05 · Chẩn đoán hình học tĩnh trên bản đồ từ importScene. Không lọc phát hiện.
 * Hai tỷ lệ đều chia cho toàn bộ chiều cao giả định (m). Cờ chân xét riêng Z=0.
 */
export function verticalVisibility(map, cameraId, point, {enabled=false,height=1.5}={}) {
  if (enabled === false) return null;
  check(enabled === true,'ENABLED');
  const camera = map?.cameras?.find(c => c.camera_id === cameraId);
  check(camera && Array.isArray(point) && point.length === 2 && finite(point[0]) &&
    finite(point[1]) && finite(height) && height > 0,'RAY');
  const {width,depth} = map.floor_geometry;
  const [x,y] = point;
  if (x < 0 || x > width || y < 0 || y > depth) {
    return {inFrameFraction:null,visibleFraction:null,footInFrame:null,footVisible:null,status:'unknown'};
  }

  const params = camera.camera_parameters;
  const {low,high,footInFrame} = frameInterval(params,point,height);
  const inFrameFraction = Math.max(0,high-low)/height;
  // Các hộp đều bắt đầu ở sàn. Hợp các khoảng che [0,limit) chỉ cần cận lớn nhất.
  let limit = 0;
  if (inFrameFraction > 0 || footInFrame) {
    for (const box of map.obstacles) {
      limit = Math.max(limit,shadowLimit(params.center,point,box,high));
      if (limit > 0 && limit >= high) break;
    }
  }
  const visibleFraction = Math.max(0,high-Math.max(low,limit))/height;
  const footVisible = footInFrame && limit === 0;
  const status = inFrameFraction === 0 ? 'outside_fov'
    : visibleFraction === 0 ? 'occluded_candidate'
    : !footInFrame ? 'feet_outside'
    : footVisible ? 'visible_candidate' : 'feet_hidden';
  return {inFrameFraction,visibleFraction,footInFrame,footVisible,status};
}
