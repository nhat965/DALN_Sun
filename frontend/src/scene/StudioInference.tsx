import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { Button, Status } from '../ui/primitives';
import type { MapProps } from './SemanticMap';
import type { Heat } from './semanticTwinData';
import type { StudioCameraRecord, StudioStore } from './studioTypes';

const point = z.tuple([z.number(), z.number()]);
const scope = { storeId: z.string(), cameraId: z.string(), revision: z.number().int(), runId: z.string(),
  calibrationRevision: z.number().int().nullable() };
const eventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), ...scope, width: z.number(), height: z.number(),
    timebase: z.object({ numerator: z.number().positive(), denominator: z.number().positive() }),
    firstPts: z.number().int(), sourceWindow: z.tuple([z.number().int(), z.number().int().positive()]), projectionStatus: z.string() }),
  z.object({ type: z.literal('frame'), ...scope, index: z.number().int().nonnegative(), pts: z.number().int(),
    timestampSeconds: z.number(), processed: z.literal(true), jpegBase64: z.string(),
    boxes: z.array(z.object({ xyxy: z.tuple([z.number(), z.number(), z.number(), z.number()]), footpoint: point,
      score: z.number(), localId: z.string().nullable(), floorPoint: z.tuple([z.number(), z.number(), z.literal(0)]).nullable(),
      projectionStatus: z.string() })) }),
  z.object({ type: z.literal('end'), ...scope, frames: z.number().int(), droppedFrames: z.number().int(),
    elapsedMs: z.number(), detections: z.number().int(), projected: z.number().int(),
    heatmap: z.object({ cellSize: z.number().positive(), seconds: z.number().nonnegative(),
      cells: z.array(z.object({ x: z.number(), y: z.number(), seconds: z.number().positive() })) }) }),
  z.object({ type: z.literal('error'), message: z.string() }),
]);
type Event = z.infer<typeof eventSchema>;
type Frame = Extract<Event, { type: 'frame' }>;
type End = Extract<Event, { type: 'end' }>;

async function* readEvents(response: Response) {
  if (!response.ok || !response.body) {
    const error = await response.json().catch(() => undefined);
    throw new Error(error?.error ?? error?.message ?? 'Không mở được phiên suy luận.');
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (pending + value).split('\n');
      pending = lines.pop() ?? '';
      for (const row of lines) if (row.trim()) yield eventSchema.parse(JSON.parse(row));
      if (pending.length > 4_000_000) throw new Error('Ảnh khung vượt giới hạn.');
    }
    if (pending.trim()) yield eventSchema.parse(JSON.parse(pending));
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

function asHeat(result?: End): Heat | undefined {
  if (!result) return undefined;
  const { heatmap } = result;
  const cells = heatmap.cells.map(({ x, y, seconds }) => ({ x, y, personSeconds: seconds }));
  return { cellSize: heatmap.cellSize, cells, seconds: heatmap.seconds,
    maxValue: cells.reduce((max, row) => Math.max(max, row.personSeconds), 0), unit: 'track-seconds' };
}

type Props = {
  store: StudioStore; camera: StudioCameraRecord; enabled: boolean;
  onObservation: (value?: { marks: MapProps['marks']; heat?: Heat }) => void;
};
export function StudioInference({ store, camera, enabled, onObservation }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const request = useRef<AbortController>(null);
  const frames = useRef<Frame[]>([]);
  const drawSequence = useRef(0);
  const [frame, setFrame] = useState<Frame>();
  const [complete, setComplete] = useState<End>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [maxFrames, setMaxFrames] = useState(150);
  const [position, setPosition] = useState(0);
  useEffect(() => () => {
    request.current?.abort();
    drawSequence.current++;
  }, []);

  function publish(row: Frame, result?: End) {
    const marks = row.boxes.flatMap(box => box.localId && box.floorPoint ? [{
      key: box.localId, point: [box.floorPoint[0], box.floorPoint[1]] as [number, number], color: '#1d5ad1',
    }] : []);
    onObservation({ marks, heat: asHeat(result) });
  }

  async function present(row: Frame, offset: number, result?: End) {
    const sequence = ++drawSequence.current;
    const bytes = Uint8Array.from(atob(row.jpegBase64), character => character.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    try {
      if (drawSequence.current !== sequence || !canvas.current) return;
      if (image.width !== camera.width || image.height !== camera.height) throw new Error('Khung hình sai độ phân giải.');
      const context = canvas.current.getContext('2d');
      if (!context) throw new Error('Không vẽ được khung video.');
      context.drawImage(image, 0, 0);
      setFrame(row);
      setPosition(offset);
      publish(row, result);
    } finally { image.close(); }
  }

  async function start() {
    if (!enabled || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    frames.current = [];
    setFrame(undefined);
    setComplete(undefined);
    setError('');
    setBusy(true);
    onObservation(undefined);
    const query = new URLSearchParams({ storeId: store.id, cameraId: camera.id,
      revision: String(store.revision), maxFrames: String(maxFrames) });
    let session: Extract<Event, { type: 'start' }> | undefined, last: Frame | undefined, ended = false;
    try {
      const response = await fetch('/studio/inference?' + query, { method: 'POST', signal: controller.signal });
      for await (const event of readEvents(response)) {
        if (controller.signal.aborted) return;
        if (event.type === 'error') throw new Error(event.message);
        if (ended || event.storeId !== store.id || event.cameraId !== camera.id || event.revision !== store.revision ||
          (session && (event.runId !== session.runId || event.calibrationRevision !== session.calibrationRevision)) ||
          (event.calibrationRevision !== null && event.calibrationRevision !== camera.calibration?.revision)) {
          throw new Error('Phiên suy luận trả sai cửa hàng, camera hoặc phiên bản hiệu chuẩn.');
        }
        if (event.type === 'start') {
          if (session || event.width !== camera.width || event.height !== camera.height ||
            event.sourceWindow[0] !== 0 || event.sourceWindow[1] > maxFrames) throw new Error('Metadata tệp không khớp camera.');
          session = event;
        } else if (event.type === 'frame') {
          if (!session || event.index >= session.sourceWindow[1] || (last && (event.index <= last.index || event.pts <= last.pts)) ||
            Math.abs(event.timestampSeconds - (event.pts - session.firstPts) * session.timebase.numerator / session.timebase.denominator) > 1e-6 ||
            event.boxes.some(box => (box.floorPoint && (!session?.calibrationRevision || !box.localId)) ||
              (box.localId && !box.localId.startsWith(event.storeId + ':' + event.cameraId + ':' + event.runId + ':')))) {
            throw new Error('Khung, PTS hoặc vị trí thiếu ràng buộc nguồn.');
          }
          frames.current.push(event);
          await present(event, frames.current.length - 1);
          last = event;
        } else {
          if (!session || event.frames !== frames.current.length || event.frames + event.droppedFrames !== session.sourceWindow[1]) {
            throw new Error('Số khung kết thúc khác cửa sổ đã đọc.');
          }
          ended = true;
          setComplete(event);
          if (last) publish(last, event);
        }
      }
      if (!ended && !controller.signal.aborted) throw new Error('Phiên suy luận thiếu kết quả kết thúc.');
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Lỗi đọc kết quả.');
    } finally {
      request.current = null;
      setBusy(false);
    }
  }

  return <div className="studio-stream" data-studio-stream={busy ? 'running' : complete ? 'complete' : 'idle'}
    data-presented-frame={frame?.index} data-presented-pts={frame?.pts} data-projected-count={frame?.boxes.filter(box => box.floorPoint).length}>
    <div className="studio-stream-actions">
      <label>Số khung đầu tệp<input type="number" min="1" max="150" step="1" value={maxFrames}
        onChange={event => setMaxFrames(event.currentTarget.valueAsNumber || 1)} disabled={busy}/></label>
      <Button variant="primary" disabled={!enabled || busy || maxFrames < 1 || maxFrames > 150}
        onClick={() => void start()}>Chạy suy luận video</Button>
      <Button disabled={!busy} onClick={() => request.current?.abort()}>Dừng</Button>
      {complete && <Status tone="success">{complete.frames} khung · {complete.detections} phát hiện · {complete.projected} vị trí</Status>}
    </div>
    {!enabled && <p>Lưu camera và cấu hình để xử lý tệp.</p>}
    {enabled && !camera.calibration?.videoSha256 && <p>Video chưa gắn hiệu chuẩn. Suy luận sẽ hiển thị phát hiện, vị trí trên mặt bằng đang khóa.</p>}
    {error && <p role="alert" className="studio-problem">{error}</p>}
    {frame && <div className="studio-stream-meta">
      <span>Khung {frame.index} · PTS {frame.pts} · {frame.timestampSeconds.toFixed(3)} giây</span>
      <span>Camera {frame.cameraId} · Hiệu chuẩn {frame.calibrationRevision ?? 'chưa gắn'}</span>
      {complete && <span>{complete.droppedFrames} khung thiếu · {complete.heatmap.seconds.toFixed(3)} giây theo dõi hợp lệ</span>}
    </div>}
    <div className="studio-stream-media" style={{ display: frame ? undefined : 'none' }}>
      <canvas ref={canvas} width={camera.width} height={camera.height} role="img" aria-label="Khung video từ bộ suy luận"/>
      {frame && <svg viewBox={`0 0 ${camera.width} ${camera.height}`} aria-label="Box phát hiện và chân người">
        {frame.boxes.map(({ xyxy: [x0, y0, x1, y1], footpoint: [x, y], localId, projectionStatus }, index) =>
          <g key={index} data-projection-status={projectionStatus}><rect x={x0} y={y0} width={x1 - x0} height={y1 - y0}/>
            <circle cx={x} cy={y} r={4}/>
            <text x={x0} y={Math.max(16, y0 - 5)}>{localId?.split(':').at(-1) ?? 'người'} · {projectionStatus}</text>
          </g>)}
      </svg>}
    </div>
    {!busy && frames.current.length > 1 && <label className="studio-frame-slider">Khung đã xử lý
      <input aria-label="Khung đã xử lý" type="range" min={0} max={frames.current.length - 1} value={position}
        onChange={event => {
          const index = Number(event.currentTarget.value);
          void present(frames.current[index], index, complete).catch(cause => setError(String(cause)));
        }}/></label>}
  </div>;
}
