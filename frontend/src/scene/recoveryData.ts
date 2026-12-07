import { z } from 'zod';
import { readTwin, xy, type ObjectGeometry, type Point } from './semanticTwinData';

const finite = z.number().finite();
const index = z.number().int().nonnegative();
const xyz = z.tuple([finite, finite, finite]);
const imageUrl = z.string().regex(/^\/twin\/recovery-image\/[A-Za-z0-9_-]+\/(native|rectified)\.jpg$/);
const image = z.object({ url: imageUrl, width: index.positive(), height: index.positive() });
const inspectSchema = z.object({
  cameraId: z.string(), sourceFrame: index, pts: index,
  native: image,
  rectified: image.extend({ fx: finite.positive(), fy: finite.positive(), cx: finite, cy: finite }),
  pose: z.object({ center: xyz, right: xyz, down: xyz, forward: xyz }),
  objects: z.array(z.object({ id: z.string(), analysisQualified: z.boolean(),
    edges: z.array(z.object({ native: z.array(z.array(xy)), rectified: z.array(z.array(xy)) })) })),
  landmarks: z.array(z.object({ id: z.string(), world: xyz, observed: xy,
    pixel: xy.nullable(), rectified: xy.nullable(), residualPixels: finite.nonnegative().nullable() })),
});
export type Inspection = z.infer<typeof inspectSchema>;
export type WorldPoint = z.infer<typeof xyz>;
export type Landmark = { id: string; world: WorldPoint; observed: Point };

export async function inspectCamera(cameraId: string, sourceFrame: number, objects: ObjectGeometry[], landmarks: Landmark[], signal: AbortSignal) {
  const body = {
    cameraId, sourceFrame, objects: objects.map(({ id, coordinates, heightMetres, analysisQualified }) =>
      ({ id, coordinates, heightMetres, analysisQualified })), landmarks,
  };
  const result = await readTwin('/twin/recovery-inspect.json', inspectSchema, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  if (result.cameraId !== cameraId || result.sourceFrame !== sourceFrame || result.pts !== sourceFrame * 1024) {
    throw new Error('Ảnh đối chiếu chưa khớp camera hoặc mốc phát lại.');
  }
  return result;
}

const streamSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), mode: z.literal('FILE_STREAM_INFERENCE'), cameraId: z.string(),
    width: index.positive(), height: index.positive(),
    timebase: z.object({ numerator: z.literal(1), denominator: z.literal(15360) }) }),
  z.object({ type: z.literal('frame'), index, pts: index, processed: z.boolean(), jpegBase64: z.string(),
    processingMs: finite.nonnegative(), boxes: z.array(z.object({
      xyxy: z.tuple([finite, finite, finite, finite]), score: finite.min(0).max(1),
      localId: z.string().nullable(), floorPoint: xyz.nullable(),
    })) }),
  z.object({ type: z.literal('end'), frames: index, droppedFrames: index, elapsedMs: finite.nonnegative() }),
  z.object({ type: z.literal('error'), message: z.string() }),
]);
export type StreamEvent = z.infer<typeof streamSchema>;
export type StreamFrame = Extract<StreamEvent, { type: 'frame' }>;
export type StreamStart = Extract<StreamEvent, { type: 'start' }>;
export type StreamEnd = Extract<StreamEvent, { type: 'end' }>;
export async function* readInference(cameraId: string, signal: AbortSignal) {
  const response = await fetch('/twin/recovery-stream.ndjson?' + new URLSearchParams({ cameraId }), { signal });
  if (!response.ok || !response.body) throw new Error('Chưa mở được nguồn suy luận từ tệp.');
  const input = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  function parse(line: string) {
    const row = streamSchema.parse(JSON.parse(line));
    if (row.type === 'error') throw new Error(row.message);
    return row;
  }
  try {
    while (true) {
      const { value, done } = await input.read();
      if (done) break;
      buffer += value;
      let newline = buffer.indexOf('\n');
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) yield parse(line);
        newline = buffer.indexOf('\n');
      }
      if (buffer.length > 2_000_000) throw new Error('Khung nguồn vượt kích thước cho phép.');
    }
    if (buffer.trim()) yield parse(buffer.trim());
  } finally {
    await input.cancel().catch(() => {});
    input.releaseLock();
  }
}
