import { useEffect, useRef, type RefObject } from 'react';
import { Status } from '../ui/primitives';
import { frameStep, type Box, type Camera, type Frame, type Point } from './semanticTwinData';

export function Footpoint({ box, width, height }: { box: Box; width: number; height: number }) {
  const [x0, y0, x1, y1] = box.xyxy;
  const cx = (x0 + x1) / 2;
  if (box.floorPoint) return <circle cx={cx} cy={y1} r="7" className="st-footpoint"
    data-position="estimated"><title>Điểm chiếu ước lượng từ đáy khung phát hiện</title></circle>;
  return <text x={Math.max(9, Math.min(width - 9, cx))} y={Math.min(height - 5, Math.max(16, y0 + 17))} textAnchor="middle"
    className="st-stream-id st-footpoint" data-position="unavailable" aria-label="Không có điểm chiếu">×</text>;
}

export type Presented = { camera: string; frame: number; time: number };
type CameraProps = {
  camera: Camera;
  options: Camera[];
  label: string;
  video: RefObject<HTMLVideoElement | null>;
  current?: Frame;
  time?: number;
  boxes: boolean;
  selectedTrack: string;
  selectedCamera: boolean;
  annotation?: { pixel: Point };
  ready: boolean;
  error?: string;
  onCamera: (id: string) => void;
  onPresented: (presented: Presented) => void;
  onReady: (ready: boolean) => void;
  onTrack: (id: string) => void;
  onInspect: () => void;
  onAnnotate?: (pixel: Point) => void;
};

export function SemanticCamera(props: CameraProps) {
  const { camera, options, label, video, current, time, boxes, selectedTrack, selectedCamera, annotation,
    ready, error, onCamera, onPresented, onReady, onTrack, onInspect, onAnnotate } = props;
  const callbacks = useRef({ onPresented, onReady });
  callbacks.current = { onPresented, onReady };
  useEffect(() => {
    const node = video.current;
    if (!node) return;
    let handle: number;
    if (!node.requestVideoFrameCallback) return;
    const present: VideoFrameRequestCallback = (_, metadata) => {
      const frame = Math.round(metadata.mediaTime / frameStep);
      if (frame >= 0 && frame < camera.frameCount && Math.abs(metadata.mediaTime - frame * frameStep) < frameStep / 4) {
        callbacks.current.onPresented({ camera: camera.id, frame, time: metadata.mediaTime });
      }
      handle = node.requestVideoFrameCallback(present);
    };
    handle = node.requestVideoFrameCallback(present);
    return () => { node.cancelVideoFrameCallback(handle); node.pause(); };
  }, [camera.id, camera.frameCount, video]);
  return <div className="st-camera" data-camera={camera.id} data-frame={current?.index} data-pts={current?.pts} data-media-time={time}>
    <div className="st-camera-top">
      <label>{label}<select aria-label={label} value={camera.id} onChange={event => onCamera(event.target.value)}>
        {options.map(row => <option key={row.id} value={row.id}>{row.id}</option>)}
      </select></label>
      <button type="button" className="st-camera-focus" aria-pressed={selectedCamera} onClick={onInspect}>Định vị</button>
    </div>
    <div className="st-video" style={{ aspectRatio: camera.width / camera.height }}>
      <video ref={video} src={camera.videoUrl} preload="auto" muted playsInline aria-label={'Bản ghi ' + camera.id}
        onLoadedData={event => onReady(Boolean(event.currentTarget.requestVideoFrameCallback))} onError={() => onReady(false)}/>
      {(boxes || annotation || onAnnotate) && <svg viewBox={`0 0 ${camera.width} ${camera.height}`} className={onAnnotate ? 'st-annotating' : undefined}
        aria-label={'Điểm và phát hiện của ' + camera.id} onClick={event => {
          const matrix = event.currentTarget.getScreenCTM();
          if (!matrix || !onAnnotate) return;
          const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
          onAnnotate([point.x, point.y]);
        }}>
        {boxes && current?.boxes.map((box, index) => {
          const { xyxy: [x1, y1, x2, y2], localId } = box;
          return <g key={index}>
          <rect x={x1} y={y1} width={x2 - x1} height={y2 - y1}
            data-detection={index} role={localId ? 'button' : undefined}
            tabIndex={localId && !onAnnotate ? 0 : undefined} aria-label={localId ? 'Chọn ' + localId : undefined}
            className={localId && localId === selectedTrack ? 'st-box-selected' : 'st-box'}
            onClick={event => { if (localId && !onAnnotate) { event.stopPropagation(); onTrack(localId); } }}
            onKeyDown={event => { if (localId && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onTrack(localId); } }}/>
          <Footpoint box={box} width={camera.width} height={camera.height}/>
          </g>;
        })}
        {annotation && <circle cx={annotation.pixel[0]} cy={annotation.pixel[1]} r="9" fill="#2563eb" stroke="white" strokeWidth="3"/>}
      </svg>}
    </div>
    <div className="st-camera-meta">
      <span>{current ? `Khung ${current.index} · PTS ${current.pts}` : ready ? 'Đang chờ khung xác nhận' : 'Đang tải video'}</span>
      {current && !current.processed && <Status tone="warning">Khung không xử lý</Status>}
      {boxes && current?.boxes.length ? <span>● Ước lượng · × Không có điểm chiếu</span> : null}
    </div>
    {error && <p role="alert">{error}</p>}
  </div>;
}
