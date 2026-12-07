import { ArrowUpRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PlaybackBar } from '../playback/PlaybackBar';
import type { PlaybackSpeed } from '../playback/clock';
import { frameAtPresentedTime } from '../playback/research';
import type { CITICSite, CITICVideo } from '../citic';
import './citic-playback.css';

const legendNumber = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });

type Props = {
  site: CITICSite;
  video: CITICVideo;
  cameraId: CITICVideo['cameras'][number]['id'];
  initialFrame?: number;
  trackId?: string;
  onCamera: (id: string) => void;
  onTrack: (id: string) => void;
  onOpenBehavior?: (camera: CITICVideo['cameras'][number]['id'], frame?: number) => void;
  renderMap: (frame: number, layers: { heat: boolean; paths: boolean; positions: boolean; coverage: boolean }) => ReactNode;
  renderFacts: (frame: number | undefined) => ReactNode;
};

export function CiticPlayback({ site, video, cameraId, initialFrame = 0, trackId, onCamera, onTrack, onOpenBehavior, renderMap, renderFacts }: Props) {
  const media = useRef<HTMLVideoElement>(null);
  const requested = useRef<number | null>(initialFrame);
  const [target, setTarget] = useState(initialFrame);
  const [presented, setPresented] = useState<{ offset: number; time: number }>();
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [error, setError] = useState('');
  const [overlay, setOverlay] = useState(true);
  const [heat, setHeat] = useState(false);
  const [paths, setPaths] = useState(true);
  const [positions, setPositions] = useState(true);
  const [coverage, setCoverage] = useState(true);
  const { timeline } = site;
  const { frames, timebase } = timeline;
  const last = frames.length - 1;
  const stepSeconds = (frames[1].ticks - frames[0].ticks) * timebase.numerator / timebase.denominator;
  const camera = site.cameras.find(row => row.id === cameraId)!;
  const binding = video.cameras.find(row => row.id === cameraId)!;
  const track = site.tracks.find(row => row.id === trackId && row.cameraId === cameraId);
  const cameraTracks = site.tracks.filter(row => row.cameraId === cameraId);
  const peakHeat = Math.max(1, ...site.heatmap.cameras.flatMap(row => row.cells.map(cell => cell.seconds)));
  const frame = presented ? frames[presented.offset] : undefined;
  const boxes = presented ? camera.frames[presented.offset].boxes : [];
  const point = track?.points.find(point => point.frame === frame?.index);

  useEffect(() => {
    const element = media.current!;
    if (!element.requestVideoFrameCallback) return;
    let callback: number;
    function receive(_: number, actual: VideoFrameCallbackMetadata) {
      const offset = frameAtPresentedTime(timeline, actual.mediaTime);
      if (offset < 0) {
        setPresented(undefined);
      } else if (requested.current === null || requested.current === offset) {
        requested.current = null;
        setPresented({ offset, time: actual.mediaTime });
        if (offset === last) element.pause();
      }
      callback = element.requestVideoFrameCallback(receive);
    }
    callback = element.requestVideoFrameCallback(receive);
    return () => { element.cancelVideoFrameCallback(callback); element.pause(); };
  }, [timeline, last]);

  function pause() { media.current?.pause(); }
  function seekOffset(offset: number) {
    const element = media.current;
    if (!ready || !element) return;
    const next = Math.max(0, Math.min(last, offset));
    if (next === presented?.offset && !element.seeking) return;
    requested.current = next;
    setTarget(next);
    setPresented(undefined);
    // Seek within the presentation interval, away from browser rounding at its edges.
    element.currentTime = frames[next].ticks * timebase.numerator / timebase.denominator + stepSeconds / 2;
  }
  async function toggle() {
    const element = media.current;
    if (!ready || !element) return;
    if (!element.paused) { pause(); return; }
    if (presented?.offset === last || element.ended) seekOffset(0);
    try { await element.play(); }
    catch (failure) {
      if (!(failure instanceof DOMException && failure.name === 'AbortError')) setError('Trình duyệt chưa phát được bản ghi.');
    }
  }

  const offset = presented?.offset ?? target;
  const detail = frame ? `PTS ${frame.ticks} · ${(frame.ticks * timebase.numerator / timebase.denominator).toFixed(2)} s` : undefined;
  const status = error || (!frame ? 'Đang chờ khung hình đã xác minh.' : track ?
    point?.position ? 'Có vị trí chiếu tại khung này.' : point?.mappingStatus && point.mappingStatus !== 'NO_OBSERVATION' ?
      'Có phát hiện trên video. Vị trí chiếu nằm ngoài miền hợp lệ.' : point?.state === 'TERMINATED' ?
        'Quỹ đạo kết thúc tại khung này.' : 'Quỹ đạo không có quan sát tại khung này.' :
    boxes.length ? `${boxes.length} phát hiện AI tại khung này.` : 'Không có phát hiện AI tại khung này.');
  return <section className="sc-card sc-citic-replay" aria-label="Phát lại video và mặt bằng CITIC">
    <div className="sc-heading"><div><h2>CITIC Capture 3 · Sảnh HA</h2>
      <p>Nghiên cứu phi bán lẻ · Bản ghi ngoại tuyến · Quỹ đạo ẩn danh theo từng camera</p></div>
      {onOpenBehavior&&<button type="button" className="sc-evidence-action" onClick={()=>onOpenBehavior(cameraId,frame?.index)}>Phân tích hiện diện <ArrowUpRight size={14}/></button>}
    </div>
    <div className="sc-citic-controls">
      <label>Camera<select aria-label="Camera nghiên cứu" value={cameraId} onChange={event => onCamera(event.currentTarget.value)}>
        {video.cameras.map(row => <option key={row.id} value={row.id}>{row.id}</option>)}
      </select></label>
      <label>Quỹ đạo<select aria-label="Quỹ đạo theo camera" value={track?.id ?? ''} onChange={event => {
        const id = event.currentTarget.value;
        if (id) onTrack(id); else onCamera(cameraId);
      }}><option value="">Tất cả quỹ đạo</option>
        {cameraTracks.map(row => <option key={row.id} value={row.id}>{row.id.split(':')[1]}</option>)}
      </select></label>
      {track&&<button type="button" className="sc-evidence-action" onClick={()=>onCamera(cameraId)}>Bỏ chọn quỹ đạo</button>}
    </div>
    <div className="sc-citic-controls sc-citic-layers" role="group" aria-label="Lớp video và mặt bằng">
      <label className="sc-camera-overlay-option"><input type="checkbox" checked={overlay} onChange={event => setOverlay(event.currentTarget.checked)}/> Khung phát hiện</label>
      <label className="sc-camera-overlay-option"><input type="checkbox" checked={paths} onChange={event => setPaths(event.currentTarget.checked)}/> Vệt quỹ đạo</label>
      <label className="sc-camera-overlay-option"><input type="checkbox" checked={positions} onChange={event => setPositions(event.currentTarget.checked)}/> Vị trí chiếu</label>
      <label className="sc-camera-overlay-option"><input type="checkbox" checked={coverage} onChange={event => setCoverage(event.currentTarget.checked)}/> Vùng phủ công bố</label>
      <label className="sc-camera-overlay-option"><input type="checkbox" checked={heat} onChange={event => setHeat(event.currentTarget.checked)}/> Mật độ cả đoạn</label>
    </div>
    <div className="sc-citic-panels" data-frame={frame?.index} data-pts={frame?.ticks} data-media-time={presented?.time}>
      <div><h3>Bản ghi {cameraId}</h3>
        <div className="sc-citic-video" style={{ aspectRatio: camera.width / camera.height }}>
          <video ref={media} src={binding.url} muted playsInline preload="auto" aria-label={`Bản ghi ${cameraId}`}
            onLoadedMetadata={event => {
              const element = event.currentTarget;
              if (!element.requestVideoFrameCallback || element.videoWidth !== camera.width || element.videoHeight !== camera.height ||
                !Number.isFinite(element.duration) || Math.abs(element.duration - frames.length * stepSeconds) > stepSeconds / 2) {
                setError('Bản ghi không khớp hình học, thời gian hoặc khả năng giải mã của trình duyệt.');
              } else {
                setReady(true);
                if (initialFrame > 0) element.currentTime = initialFrame * stepSeconds + stepSeconds / 2;
              }
            }} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
            onError={() => { setReady(false); setPlaying(false); setPresented(undefined); setError('Chưa tải được bản ghi camera đã xác minh.'); }}/>
          {frame && !error && overlay && <svg viewBox={`0 0 ${camera.width} ${camera.height}`} aria-label="Phát hiện AI" data-frame={frame.index}>
            {boxes.map(({ xyxy: [left, top, right, bottom], trackId: id }, index) => <g key={index}
              className={`sc-detection${id && id === track?.id ? ' is-active' : ''}`} data-track={id ?? undefined}
              role={id ? 'button' : undefined} aria-label={id ? `Chọn quỹ đạo ${id}` : undefined} tabIndex={id ? 0 : undefined}
              onClick={() => { if (id) onTrack(id); }} onKeyDown={event => {
                if (id && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onTrack(id); }
              }}><rect x={left} y={top} width={right - left} height={bottom - top}/>
              {id && <text x={left + 4} y={Math.max(20, top - 4)}>{id.split(':')[1]}</text>}
            </g>)}
          </svg>}
        </div>
      </div>
      <div><h3>Mặt bằng và vị trí chiếu</h3>{renderMap(error ? -1 : frame?.index ?? -1, { heat, paths, positions, coverage })}
        {(coverage||heat)&&<p className="sc-citic-legend">
          {coverage&&<span>Viền nét đứt · Vùng quan sát do nguồn công bố</span>}
          {heat&&<span>Màu đậm · 0–{legendNumber.format(peakHeat)} quỹ đạo·giây/ô · thang chung hai camera</span>}
        </p>}
      </div>
    </div>
    <PlaybackBar label="Mốc bản ghi CITIC" stamp={frame ? `Khung ${frame.index}` : `Khung ${frames[offset].index} đang chờ`} detail={detail}
      sliderStep={stepSeconds} controller={{ start: 0, end: ready && !error ? last * stepSeconds : 0, time: offset * stepSeconds,
        playing, speed, pause, toggle: () => void toggle(), seek: time => seekOffset(Math.round(time / stepSeconds)),
        step: direction => { pause(); seekOffset(offset + (direction ?? 1)); }, restart: () => { pause(); seekOffset(0); },
        setSpeed: rate => { if (media.current) media.current.playbackRate = rate; setSpeed(rate); } }}/>
    <div className="sc-citic-replay-status">
      <p role={error ? 'alert' : undefined} data-observation-state={point?.mappingStatus ?? (point?.position ? 'VALID' : 'NO_OBSERVATION')}>{status}</p>
      <p>{camera.calibrationKind === 'IMAGE_TO_MAP_HOMOGRAPHY' ? 'Homography do nguồn công bố' : 'Pinhole chiếu xuống z = 0'} · Mét, trục Y hướng xuống. Quỹ đạo ẩn danh theo camera và phiên. Đồng bộ vật lý giữa các camera chưa xác minh. Độ chính xác định vị chưa đánh giá.</p>
      <p>Video và mặt bằng gốc: {video.provenance.sourceVideo}. Bản phát không tiếng và dữ liệu suy ra từ mô hình: {video.provenance.playbackClip}.</p>
      <p>{site.source.attribution} · {site.source.license}</p>
      <details><summary>Chi tiết camera và số liệu quan sát</summary>
        <p>Mô hình dự đoán YOLOX-Tiny và ByteTrack.</p>{renderFacts(frame?.index)}</details>
    </div>
  </section>;
}
