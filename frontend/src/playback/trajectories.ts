import type { StoreScope } from '../types.ts';

export type XY = [number, number];
type Waypoint = { seconds: number; xy: XY; status: 'MODELLED_WAYPOINT' };
export type ModelledTrajectory = {
  id: string;
  scope: StoreScope;
  source: 'SIMULATED_ROUTE_WAYPOINTS';
  lifecycle: { startSeconds: number; endExclusive: number };
  points: readonly Waypoint[];
};
type Paths = readonly (readonly (readonly number[])[])[];
type Window = { start: number; end: number };
const modelPoint = (point: readonly number[]) => point.length === 3 && point.every(Number.isFinite);
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const xy = (a: readonly number[], b: readonly number[], u: number): XY => [lerp(a[1], b[1], u), lerp(a[2], b[2], u)];

export function normalizeTrajectories(paths: Paths, scope: StoreScope): ModelledTrajectory[] {
  return paths.flatMap((path, index) => {
    if (path.length < 2 || path.some((point, i) => !modelPoint(point) || (i > 0 && point[0] <= path[i - 1][0])) ||
      path[0][0] < scope.startSeconds || path.at(-1)![0] > scope.endSeconds) return [];
    return [{
      id: 'fixture-path-' + (index + 1),
      scope,
      source: 'SIMULATED_ROUTE_WAYPOINTS',
      lifecycle: { startSeconds: path[0][0], endExclusive: path.at(-1)![0] },
      points: path.map(([seconds, x, y]) => ({ seconds, xy: [x, y], status: 'MODELLED_WAYPOINT' })),
    }];
  });
}

export function trajectoryPosition(path: readonly (readonly number[])[], time: number): XY | undefined {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    if (!modelPoint(a) || !modelPoint(b) || time < a[0] || time >= b[0]) continue;
    return xy(a, b, (time - a[0]) / (b[0] - a[0]));
  }
}

// Compute the visible part of each segment in [currentTime - trailLength, currentTime].
// The time-window approach follows deck.gl TripsLayer; coordinates remain metres.
export function visibleTrail(path: readonly (readonly number[])[], currentTime: number, trailLength: number) {
  return Array.from(validIntervals([path], { start: currentTime - trailLength, end: currentTime }), ({ a, b, lo, hi }) => ({
    from: xy(a, b, lo), to: xy(a, b, hi),
    alpha: (lerp(a[0], b[0], hi) - (currentTime - trailLength)) / trailLength,
  }));
}

function* validIntervals(paths: Paths, { start, end }: Window) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return;
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], seconds = b[0] - a[0];
      if (!modelPoint(a) || !modelPoint(b) || seconds <= 0) continue;
      const lo = Math.max(0, (start - a[0]) / seconds);
      const hi = Math.min(1, (end - a[0]) / seconds);
      if (lo < hi) yield { a, b, lo, hi, seconds };
    }
  }
}

const cross = (a: XY, b: XY) => a[0] * b[1] - a[1] * b[0];
const subtract = (a: readonly number[], b: readonly number[]): XY => [a[0] - b[0], a[1] - b[1]];
function gridBreaks(out: number[], a: number, b: number, lo: number, hi: number, size: number) {
  if (a === b) return;
  const left = lerp(a, b, lo), right = lerp(a, b, hi);
  const first = Math.floor(Math.min(left, right) / size) + 1;
  const last = Math.floor(Math.max(left, right) / size);
  for (let i = first; i <= last; i++) {
    const u = (i * size - a) / (b - a);
    if (lo < u && u < hi) out.push(u);
  }
}
function polygonBreaks(out: number[], a: XY, b: XY, lo: number, hi: number, polygon: readonly XY[]) {
  const direction = subtract(b, a);
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i], q = polygon[(i + 1) % polygon.length];
    const edge = subtract(q, p), d = cross(direction, edge);
    if (Math.abs(d) < 1e-10) continue;
    const offset = subtract(p, a);
    const u = cross(offset, edge) / d, v = cross(offset, direction) / d;
    if (lo < u && u < hi && 0 <= v && v <= 1) out.push(u);
  }
}
function covers([x, y]: XY, polygon: readonly XY[]) {
  let inside = false;
  for (let i = 0; i < polygon.length; i++) {
    const [ax, ay] = polygon[i], [bx, by] = polygon[(i + 1) % polygon.length];
    if (Math.abs(cross([x - ax, y - ay], [bx - ax, by - ay])) < 1e-10 &&
      Math.min(ax, bx) <= x && x <= Math.max(ax, bx) && Math.min(ay, by) <= y && y <= Math.max(ay, by)) return true;
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
  }
  return inside;
}

export function heatmapForWindow(paths: Paths, window: Window, { cellSize = 1, polygon }: {
  cellSize?: number; polygon?: readonly XY[];
} = {}) {
  if (cellSize !== 1 || (polygon && polygon.length < 3)) throw new Error('Expected 1 m cells and a valid zone polygon');
  const cells = new Map<string, { x: number; y: number; personSeconds: number }>();
  for (const { a, b, lo, hi, seconds } of validIntervals(paths, window)) {
    const breaks = [lo, hi];
    gridBreaks(breaks, a[1], b[1], lo, hi, cellSize);
    gridBreaks(breaks, a[2], b[2], lo, hi, cellSize);
    if (polygon) polygonBreaks(breaks, [a[1], a[2]], [b[1], b[2]], lo, hi, polygon);
    breaks.sort((x, y) => x - y);
    for (let i = 1; i < breaks.length; i++) {
      const duration = seconds * (breaks[i] - breaks[i - 1]);
      if (duration <= 1e-10) continue;
      const middle = xy(a, b, (breaks[i - 1] + breaks[i]) / 2);
      if (polygon && !covers(middle, polygon)) continue;
      const x = Math.floor(middle[0] / cellSize) * cellSize, y = Math.floor(middle[1] / cellSize) * cellSize;
      const key = x + ',' + y;
      const cell = cells.get(key) ?? { x, y, personSeconds: 0 };
      cell.personSeconds += duration;
      cells.set(key, cell);
    }
  }
  return { cellSize, cells: [...cells.values()].sort((a, b) => a.y - b.y || a.x - b.x) };
}
