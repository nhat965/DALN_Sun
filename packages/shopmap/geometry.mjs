// ShopMap v1 uses rectified pixels and T_camera_from_map. All image bounds are half open.
export const finite = Number.isFinite;
export const vector = (v, n) => Array.isArray(v) && v.length === n && Array.from(v).every(finite);
export function check(condition, code) {
  if (!condition) throw new Error(code);
}
export const dot = (a, b) => a.reduce((total, x, i) => total + x * b[i], 0);
export const multiply = (a, b) => a.map(row => b[0].map((_, j) => dot(row, b.map(r => r[j]))));
const cross = (a, b) => [0, 1, 2].map(i => a[(i+1)%3]*b[(i+2)%3] - b[(i+1)%3]*a[(i+2)%3]);
const transpose = m => m[0].map((_, j) => m.map(row => row[j]));
const matrix = (m, n) => Array.isArray(m) && m.length === 3 &&
  m.every(row => vector(row, n) && row.every(v => Math.abs(v) < 1e9));
const close = (a, b) => finite(a) && Math.abs(a-b) <= 2e-5*Math.max(1, Math.abs(b));
const equal = (values, ref) => values.every((v, i) => close(v, ref[i]));
const identity = [1,0,0,0,1,0,0,0,1];

export function inverse3(m) {
  check(matrix(m, 3), 'MATRIX');
  const cofactors = m.map((_, i) => cross(m[(i+1)%3], m[(i+2)%3]));
  const det = dot(m[0], cofactors[0]);
  check(finite(det) && Math.abs(det) > 1e-12, 'SINGULAR');
  return transpose(cofactors).map(row => row.map(n => n/det));
}

export function floorProjection(K, E) {
  return multiply(K, E.map(([x, y, , w]) => [x, y, w]));
}

export function cameraParameters(camera) {
  const { K, E, camera_xyz: center, resolutions, floor_to_pixel: H, pixel_to_floor: G } = camera;
  check(matrix(K, 3) && matrix(E, 4) && vector(center, 3) && center[2] > 0 &&
    center.every(v => Math.abs(v) <= 1e4) && K[0][0] > 0 && K[1][1] > 0 &&
    K[1][0] === 0 && K[2].every((v, i) => v === Number(i === 2)), 'CAMERA');
  check(Array.isArray(resolutions) && resolutions.length > 0 && resolutions.length <= 256 &&
    resolutions.every(r => vector(r, 2) && r.every((n, i) =>
      Number.isInteger(n) && n > 0 && n <= 32768 && n === resolutions[0][i])), 'RESOLUTION');
  check((!Object.hasOwn(camera,'image_space') || camera.image_space === 'shopmap_input') &&
    camera.distortion_parameters == null, 'IMAGE_SPACE');
  const R = E.map(row => row.slice(0, 3));
  check(equal(multiply(R, transpose(R)).flat(), identity) && equal(cross(R[0], R[1]), R[2]), 'ROTATION');
  check(E.every(row => close(dot(row, [...center, 1]), 0)), 'CAMERA_CENTER');
  check(matrix(H, 3) && matrix(G, 3) && equal(H.flat(), floorProjection(K, E).flat()) &&
    equal(multiply(H, G).flat(), identity) && equal(multiply(G, H).flat(), identity), 'HOMOGRAPHY');
  return { K, E, center, resolution: resolutions[0], direction: R[2], image_space: 'shopmap_input',
    distortion_parameters: null, floor_to_pixel: H, pixel_to_floor: G };
}

function raster([u, v], [w, h]) {
  return u >= 0 && u < w && v >= 0 && v < h;
}

// Projection of an actual 3D point. A point on a shelf has nonzero Z.
export function projectXYZ(camera, point) {
  check(vector(point, 3), 'XYZ');
  const { K, E, resolution } = camera.camera_parameters;
  const optical = E.map(row => dot(row, [...point, 1]));
  if (!(optical[2] > 0)) return null;
  const pixel = K.slice(0, 2).map(row => dot(row, optical)/optical[2]);
  return raster(pixel, resolution) ? pixel : null;
}

export function projectFloor(camera, xy) {
  check(vector(xy, 2), 'XY');
  const {floor_to_pixel: H, resolution} = camera.camera_parameters;
  const [u, v, d] = H.map(row => dot(row, [...xy, 1]));
  const pixel = [u/d, v/d];
  return d > 0 && raster(pixel, resolution) ? pixel : null;
}

export function unprojectFoot(camera, pixel, size, imageSpace) {
  const {pixel_to_floor: G, resolution} = camera.camera_parameters;
  check(imageSpace === 'shopmap_input' && vector(size, 2) &&
    size.every((n, i) => n === resolution[i]), 'IMAGE_SPACE');
  check(vector(pixel, 2) && raster(pixel, size), 'PIXEL');
  const [x, y, d] = G.map(row => dot(row, [...pixel, 1]));
  check(d > 1e-12 && finite(x/d) && finite(y/d), 'BEHIND_CAMERA');
  return [x/d, y/d];
}

// Intersect a convex polygon with a linear constraint in map space. Clip
// before perspective division so a horizon cutting the floor stays finite.
function cut(poly, signed) {
  const out = [];
  for (const [i, a] of poly.entries()) {
    const b = poly[(i+1)%poly.length], da = signed(a), db = signed(b);
    if (da >= 0) out.push(a);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
      out.push(a.map((v, j) => v + (b[j]-v)*da/(da-db)));
    }
  }
  return out;
}
export const rectangle = (w, h) => [[0,0],[w,0],[w,h],[0,h]];
const signedArea = poly => poly.reduce((v, [x,y], i) => {
  const [u,w] = poly[(i+1)%poly.length];
  return v + x*w-y*u;
}, 0)/2;
export const area = poly => Math.abs(signedArea(poly));
export function footprint(camera, width, depth) {
  const { floor_to_pixel: [u,v,d], resolution: [w,h] } = camera.camera_parameters;
  const bounds = [d, u, v, d.map((x,i) => w*x-u[i]), d.map((x,i) => h*x-v[i])];
  return bounds.reduce((poly, line) => cut(poly, p => dot(line,[...p,1])), rectangle(width,depth));
}
export function intersection(a, b) {
  const side = Math.sign(signedArea(b));
  if (!side) return [];
  return b.reduce((poly,[x,y],i) => {
    const [X,Y] = b[(i+1)%b.length];
    return cut(poly, ([u,v]) => side*((X-x)*(v-y)-(Y-y)*(u-x)));
  }, a);
}
