import { useEffect, useRef, useState } from 'react';
import { Button, Status, number } from '../ui/primitives';
import { Footpoint } from './SemanticReplay';
import { readInference, type StreamEnd, type StreamFrame, type StreamStart } from './recoveryData';

type Props = {
  cameraId: string;
  boxes: boolean;
  frame?: StreamFrame;
  onFrame: (value?: StreamFrame) => void;
};

export function RecoveryInference({ cameraId, boxes, frame, onFrame }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const request = useRef<AbortController | null>(null);
  const [source, setSource] = useState<StreamStart>();
  const [complete, setComplete] = useState<StreamEnd>();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const publish = useRef(onFrame);
  publish.current = onFrame;
  useEffect(() => () => request.current?.abort(), []);

  async function start() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    publish.current(undefined);
    canvas.current?.getContext('2d')?.clearRect(0, 0, canvas.current.width, canvas.current.height);
    setSource(undefined);
    setComplete(undefined);
    setError('');
    setNotice('');
    setRunning(true);
    let width = 0, height = 0, last = -1, ended = false;
    try {
      for await (const event of readInference(cameraId, controller.signal)) {
        if (controller.signal.aborted) return;
        if (event.type === 'start') {
          if (event.cameraId !== cameraId || width) throw new Error('Phiên suy luận trả về sai nguồn.');
          width = event.width;
          height = event.height;
          setSource(event);
        } else if (event.type === 'frame') {
          if (!width || event.index <= last || event.pts !== event.index * 1024 || ended ||
            event.boxes.some(box => box.localId && !box.localId.startsWith(cameraId + ':') ||
              box.floorPoint && Math.abs(box.floorPoint[2]) > 1e-9)) throw new Error('Mốc hoặc dữ liệu suy luận không khớp nguồn.');
          const bytes = Uint8Array.from(atob(event.jpegBase64), character => character.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
          try {
            const target = canvas.current;
            if (!target || controller.signal.aborted) return;
            if (bitmap.width !== width || bitmap.height !== height) throw new Error('Ảnh suy luận sai kích thước sensor.');
            target.width = width;
            target.height = height;
            target.getContext('2d')?.drawImage(bitmap, 0, 0);
            publish.current(event);
            last = event.index;
          } finally { bitmap.close(); }
        } else if (event.type === 'end') {
          ended = true;
          setComplete(event);
        }
      }
      if (!ended && !controller.signal.aborted) throw new Error('Nguồn đã đóng trước khi trả kết quả kết thúc.');
    } catch (value) {
      if (!controller.signal.aborted) setError(value instanceof Error ? value.message : 'Không đọc được chuỗi suy luận.');
    } finally {
      if (request.current === controller) {
        request.current = null;
        setRunning(false);
      }
    }
  }

  function stop() {
    request.current?.abort();
    setNotice('Đã yêu cầu dừng. Khung cuối được giữ để đối chiếu.');
  }

  const width = source?.width ?? 896, height = source?.height ?? 672;
  return <div className="st-stream" data-stream-frame={frame?.index} data-stream-pts={frame?.pts} data-stream-state={running ? 'running' : complete ? 'completed' : 'idle'}>
    <div className="st-recovery-toolbar">
      <Button variant="primary" disabled={running} onClick={() => void start()}>Chạy suy luận từ tệp</Button>
      <Button disabled={!running} onClick={stop}>Dừng suy luận</Button>
      <Status tone={complete ? 'success' : 'neutral'}>{running ? 'Đang xử lý tệp' : complete ? 'Đã hết cửa sổ tệp' : 'Sẵn sàng'}</Status>
    </div>
    <div className="st-stream-frame" style={{ aspectRatio: width / height }}>
      <canvas ref={canvas} width={width} height={height} role="img" aria-label={'Khung video xử lý liên tục ' + cameraId}/>
      {!frame && <p>Camera {cameraId} · Khung thực sẽ hiển thị sau khi bộ suy luận xử lý.</p>}
      {frame && boxes && <svg viewBox={`0 0 ${width} ${height}`} aria-label="Phát hiện từ suy luận liên tục">
        {frame.boxes.map((box, index) => {
          const { xyxy: [x0, y0, x1, y1], localId } = box;
          return <g key={index} data-stream-detection={index}>
          <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} className="st-box"/>
          {localId && <text x={x0} y={Math.max(16, y0 - 4)} className="st-stream-id">{localId.split(':').at(-1)}</text>}
          <Footpoint box={box} width={width} height={height}/>
          </g>;
        })}
      </svg>}
    </div>
    {frame && <p className="st-map-caption">Khung {frame.index} · PTS {frame.pts} · {frame.boxes.length} phát hiện · {number(frame.processingMs)} ms xử lý</p>}
    {boxes && frame?.boxes.length ? <p className="st-map-caption">● Ước lượng · × Không có điểm chiếu</p> : null}
    {complete && <p role="status">{complete.frames} khung · bỏ {complete.droppedFrames} khung · {number(complete.elapsedMs / 1000)} giây tại nguồn</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    <p className="st-map-caption">FILE_STREAM_INFERENCE · Tệp Site03 đã cấp quyền · ID trong phiên camera.</p>
  </div>;
}
