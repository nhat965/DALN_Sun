import { z } from 'zod';

const num = z.number().finite();
const index = z.number().int().nonnegative();
export const xy = z.tuple([num, num]);
const xyz = z.tuple([num, num, num]);
const bounds = z.tuple([num, num, num, num]);
const route = z.string().regex(/^\/twin\//);
export const objectSchema = z.object({
  id: z.string(), label: z.string(), type: z.string(), coordinates: z.array(xy).min(2).nullable(),
  heightMetres: num.nonnegative().nullable(), geometryStatus: z.enum(['VERIFIED', 'RECONSTRUCTED', 'MANUALLY_ANNOTATED', 'APPROXIMATE', 'UNKNOWN']),
  analysisQualified: z.boolean(), evidence: z.unknown().optional(), method: z.unknown().optional(),
  uncertainty: z.unknown().optional(), intendedUse: z.unknown().optional(),
}).passthrough();
const cameraPose = z.object({ id: z.string(), sensorId: z.string(), position: xyz, forward: xyz.optional() });
const cameraSchema = z.object({
  id: z.string(), sensorId: z.literal('sensor0'), width: index.positive(), height: index.positive(),
  frameCount: index.positive(), videoUrl: route, replayUrl: route,
});
const zone = z.object({
  id: z.string(), label: z.string(), objectId: z.string(), coordinates: z.array(xy).min(3),
  analysisQualified: z.boolean(), geometryStatus: z.string(),
});
const binding = {
  siteId: z.literal('site03'),
  sceneId: z.literal('site03_scene03'),
  sessionId: z.literal('007_site03_sparse_tracks'),
  coordinateFrame: z.literal('dataset_world'),
};
export const manifestSchema = z.object({
  status: z.literal('AVAILABLE'), mode: z.literal('PTS_ALIGNED_FILE_REPLAY'), physicalSynchronization: z.literal('UNVERIFIED'),
  geometry: z.object({
    geometryRevision: z.string(), scope: z.object({ ...binding, unit: z.literal('metre') }),
    bounds, objects: z.array(objectSchema), displayZones: z.array(zone), cameras: z.array(cameraPose),
    coverage: z.object({ cellSize: num.positive(), byCamera: z.record(z.string(), z.array(xy)) }).optional(),
  }),
  cameras: z.array(cameraSchema).min(1),
});
const engagement = z.object({
  id: z.string(), objectId: z.string(), label: z.string(),
  approaches: index, passes: index, stops: index, observedSeconds: num.nonnegative(),
});
const heat = z.object({
  cellSize: num.positive(), cells: z.array(z.object({ x: num, y: num, personSeconds: num.nonnegative() })),
  maxValue: num.nonnegative(), seconds: num.nonnegative(), unit: z.literal('track-seconds'),
});
const box = z.object({ xyxy: bounds, localId: z.string().nullable(), floorPoint: xyz.nullable() });
const replaySchema = z.object({
  replay: z.object({
    ...binding, mode: z.literal('PTS_ALIGNED_FILE_REPLAY'), cameraId: z.string(), sensorId: z.literal('sensor0'),
    nativeTimebase: z.object({ numerator: z.literal(1), denominator: z.literal(15360) }),
    width: index.positive(), height: index.positive(), videoUrl: route,
    frames: z.array(z.object({
      index, pts: index, playbackSeconds: num.nonnegative(), processed: z.boolean(),
      invalidReason: z.string().nullish(), boxes: z.array(box),
    })).min(2),
  }),
  analysis: z.object({
    heat, occupancy: z.object({
      series: z.array(z.object({ frame: index, count: index.nullable(), detections: index.nullable() })),
      peak: index.nullable(), mean: num.nullable(),
    }),
    engagement: z.object({ qualified: z.array(engagement), exploratory: z.array(engagement), policy: z.unknown() }),
    dwell: z.unknown(), transitions: z.unknown(), fragments: z.unknown(), quality: z.unknown(),
  }),
});
export const candidateSchema = z.object({ revision: index, baseGeometryRevision: z.string(), objects: z.array(objectSchema) });
export const projectedSchema = z.object({ cameraId: z.string(), world: xyz, pixel: xy });
export type Point = z.infer<typeof xy>;
export type ObjectGeometry = z.infer<typeof objectSchema>;
export type Manifest = z.infer<typeof manifestSchema>;
export type Camera = z.infer<typeof cameraSchema>;
export type Replay = z.infer<typeof replaySchema>;
export type Frame = Replay['replay']['frames'][number];
export type Candidate = z.infer<typeof candidateSchema>;
export type Heat = z.infer<typeof heat>;
export type Box = z.infer<typeof box>;
export const frameStep = 1 / 15;

export class TwinError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

export async function readTwin<T>(url: string, schema: z.ZodType<T>, options?: RequestInit) {
  const response = await fetch(url, options);
  const raw: unknown = await response.json();
  if (!response.ok) {
    const error = z.object({ reason: z.string().optional(), error: z.string().optional(), message: z.string().optional() }).safeParse(raw);
    throw new TwinError((error.success && (error.data.reason || error.data.error || error.data.message)) || 'Không tải được dữ liệu Site03.', response.status);
  }
  const result = schema.safeParse(raw);
  if (!result.success) throw new TwinError('Dữ liệu Site03 không khớp hợp đồng hình học hoặc phát lại.', response.status);
  return result.data;
}

export async function readReplay(camera: Camera, signal: AbortSignal) {
  const data = await readTwin(camera.replayUrl, replaySchema, { signal });
  const { replay } = data;
  if (replay.cameraId !== camera.id || replay.sensorId !== camera.sensorId || replay.videoUrl !== camera.videoUrl ||
    replay.width !== camera.width || replay.height !== camera.height || replay.frames.length !== camera.frameCount ||
    replay.frames.some((frame, offset) => frame.index !== offset || frame.pts !== offset * 1024 ||
      Math.abs(frame.playbackSeconds - offset * frameStep) > 1e-5 || !frame.processed && frame.boxes.length > 0)) {
    throw new TwinError('Tệp phát lại và timeline camera không khớp.', 422);
  }
  return data;
}

export function trail(frames: Frame[], selected: string, offset: number) {
  const paths: Point[][] = [];
  let current: Point[] | undefined;
  for (const frame of frames.slice(0, offset + 1)) {
    const point = frame.boxes.find(row => row.localId === selected)?.floorPoint;
    if (!point) { current = undefined; continue; }
    if (!current) { current = []; paths.push(current); }
    current.push([point[0], point[1]]);
  }
  return paths.filter(path => path.length > 1);
}

export function shortCamera(id: string) { return id.replace(/^C0+/, '').split('_')[0]; }
