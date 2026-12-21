import {check, dot, finite} from './geometry.mjs';

// Bù làm tròn khi so hai tham số tia trong [0,1] hoặc hai cao độ cùng thang đo.
const ROUNDOFF = 4*Number.EPSILON;

// Mỗi số hạng chịu tối đa 3 lần làm tròn đầu vào, tích vô hướng E (4),
// K (3), nhân/trừ ở mép đối diện (2) và nhân/cộng tại đỉnh đoạn (2).
// Dùng γₙ/(1−γₙ) vì tổng trị tuyệt đối cũng tính bằng số dấu chấm động.
const nu = (3+4+3+2+2) * (Number.EPSILON/2);
const FRAME_ROUNDOFF = nu/(1-2*nu);
const absDot = (row,vector) => row.reduce((sum,k,i) => sum+Math.abs(k*vector[i]),0);

// Giữ riêng thang đo trước triệt tiêu của từng nửa mặt phẳng.
function frameTerms({K,resolution:[w,h]}, vector, scale) {
  const [u,v,d] = K.map(row => dot(row,vector));
  const [su,sv,sd] = K.map(row => absDot(row,scale));
  return [[u,su], [v,sv], [d,sd], [w*d-u,w*sd+su], [h*d-v,h*sd+sv]];
}

// K E [x,y,z,1] = [u,v,d] + z [du,dv,dd]. Cắt đoạn trước khi chia cho d.
function frameInterval(params, [x,y], height) {
  const {E} = params;
  const foot = [x,y,0,1];
  const base = frameTerms(params,E.map(row => dot(row,foot)),E.map(row => absDot(row,foot)));
  const vertical = E.map(row => row[2]);
  const slope = frameTerms(params,vertical,vertical);
  let low = 0, high = height, footInFrame = true;
  // b + a*z >= 0 cho trái, trên. Độ sâu, phải và dưới đòi > 0.
  for (let i=0; i<base.length; i++) {
    const [b0,sb] = base[i], [a0,sa] = slope[i];
    const bError = FRAME_ROUNDOFF*sb, aError = FRAME_ROUNDOFF*sa;
    const b = Math.abs(b0) <= bError ? 0 : b0;
    const a = Math.abs(a0) <= aError ? 0 : a0;
    const includesFoot = i < 2 ? b >= 0 : b > 0;
    if (!includesFoot) footInFrame = false;
    if (a === 0) {
      if (!includesFoot) return {low:0,high:0,footInFrame:false};
      continue;
    }
    // Chỉ đưa giao điểm về đỉnh khi phần dư tại đó nằm trong chặn sai số.
    let cut = -b/a;
    const end = b+a*height;
    if (cut > 0 && finite(end) && Math.abs(end) <= bError+aError*height) cut = height;
    if (a > 0) low = Math.max(low,cut);
    else high = Math.min(high,cut);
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
