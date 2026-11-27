export function rotateVectorByQuaternion([x, y, z, w], [vx, vy, vz]) {
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return [
    vx + w * tx + (y * tz - z * ty),
    vy + w * ty + (z * tx - x * tz),
    vz + w * tz + (x * ty - y * tx)
  ];
}

export function intersectRayWithGround(origin, direction, groundZ = 0) {
  if (Math.abs(direction[2]) < 1e-12) {
    throw new Error("Ray is parallel to the ground plane");
  }
  const distance = (groundZ - origin[2]) / direction[2];
  if (distance <= 0) {
    throw new Error("Ground intersection is behind the camera");
  }
  return origin.map((value, index) => value + distance * direction[index]);
}

export function worldToGrid([x, y], [originX, originY], cellSize) {
  return [(x - originX) / cellSize, (y - originY) / cellSize];
}

export function isPointInAabb([x, y], [minX, minY, maxX, maxY]) {
  return x >= minX && x <= maxX && y >= minY && y <= maxY;
}
