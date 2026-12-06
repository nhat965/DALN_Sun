import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { Button, Status, number } from '../ui/primitives';
import { channelLabel, rankLabel, ranks, type Channel, type Rank, type RetailEvent, type Sample, type View } from './contract';
import { encodedTime, frameIndex, frameProgress, intervalContains, mediaPath, normalizeProgress } from './review';

const emptyViews = {rank0: false, rank1: false};

function timestampLabel(status: string) {
  switch (status.toLowerCase()) {
    case 'count_match': case 'available': case 'aligned': case 'match': case 'matched': return 'Số mốc khớp số khung';
    case 'count_mismatch': case 'mismatch': return 'Số mốc lệch số khung';
    case 'empty': return 'Danh sách mốc thời gian rỗng';
    default: return 'Thiếu mốc thời gian nguồn';
  }
}

function poseLabel(status: string) {
  switch (status.toLowerCase()) {
    case 'available': case 'present': case 'complete': return 'Có dữ liệu tư thế';
    case 'partial': return 'Thiếu tư thế ở một số khung';
    case 'empty': return 'Danh sách tư thế rỗng';
    default: return 'Thiếu dữ liệu tư thế';
  }
}

type ClipProps = {
  rank: Rank;
  sampleId: string;
  view: View;
  progress: number;
  event: RetailEvent | undefined;
  channel: Channel;
  showPoint: boolean;
  register: (rank: Rank, video: HTMLVideoElement | null) => void;
  onReady: (rank: Rank, ready: boolean) => void;
};

function Clip({rank, sampleId, view, progress, event, channel, showPoint, register, onReady}: ClipProps) {
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const src = mediaPath(view.video_url, sampleId, rank);
  const point = event?.contacts[rank];
  const visible = Boolean(src && !failed && showPoint && point?.state === 'AVAILABLE');
  const frame = view.frames ? frameIndex(progress, view.frames) + 1 : null;
  const ref = useCallback((element: HTMLVideoElement | null) => register(rank, element), [rank, register]);
  const pointDescription = point?.state === 'AVAILABLE'
    ? visible ? 'Điểm chạm ' + channelLabel[channel].toLowerCase() + ' · x ' + number(point.x * 100) + '% · y ' + number(point.y * 100) + '%'
      : 'Điểm chạm hiển thị trong khoảng thao tác khi video khả dụng.'
    : point?.state === 'MISSING' ? 'Thiếu điểm chạm ở góc nhìn này.'
      : point?.state === 'NOT_PREDICTED' ? 'Mô hình chưa xác định điểm chạm.' : 'Chọn một thao tác để xem điểm chạm.';
  return <figure className="ra-clip">
    <div className="ra-clip-heading">
      <strong>{rankLabel[rank]}</strong>
      {frame !== null && <span>Khung dự kiến {number(frame)} / {number(view.frames)}</span>}
    </div>
    <div className="ra-video">
      {src && !failed
        ? <video key={reload} ref={ref} src={src} preload="metadata" muted playsInline aria-label={rankLabel[rank] + ' · Mẫu ' + sampleId}
          onLoadedMetadata={() => onReady(rank, true)} onError={() => {onReady(rank, false);setFailed(true);}}/>
        : <div className="ra-video-message" role="status">
          <span>{failed ? 'Trình duyệt chưa đọc được video này.' : 'Bản ghi của góc nhìn này chưa khả dụng.'}</span>
          {failed && <Button onClick={() => {setFailed(false);setReload(value => value + 1);}}>Tải lại video</Button>}
        </div>}
      {visible && point?.state === 'AVAILABLE' && <svg className={'ra-contact ra-contact--' + channel} viewBox="0 0 600 600" aria-hidden="true">
        <circle cx={point.x * 599 + .5} cy={point.y * 599 + .5} r="12" className="ra-contact-outline"/>
        <circle cx={point.x * 599 + .5} cy={point.y * 599 + .5} r="9" className="ra-contact-core"/>
      </svg>}
    </div>
    <figcaption>
      <span className="ra-status-row"><Status>{timestampLabel(view.timestamp_status)}</Status><Status>{poseLabel(view.pose_status)}</Status></span>
      <span>{pointDescription}</span>
    </figcaption>
  </figure>;
}

export function PairPlayer({sample, event, channel, eventSelection}: {
  sample: Sample; event: RetailEvent | undefined; channel: Channel; eventSelection: number;
}) {
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState(emptyViews);
  const [playing, setPlaying] = useState(false);
  const [stepRank, setStepRank] = useState<Rank>('rank0');
  const [playError, setPlayError] = useState(false);
  const clips = useRef<Partial<Record<Rank, HTMLVideoElement>>>({});
  const playAttempt = useRef(0);
  const position = useRef(0);
  const register = useCallback((rank: Rank, element: HTMLVideoElement | null) => {
    if (element) clips.current[rank] = element;
    else delete clips.current[rank];
  }, []);

  const pause = useCallback(() => {
    playAttempt.current += 1;
    ranks.forEach(rank => clips.current[rank]?.pause());
    setPlaying(false);
  }, []);

  const setPosition = useCallback((u: number) => {
    position.current = normalizeProgress(u);
    setProgress(position.current);
  }, []);

  const seek = useCallback((u: number) => {
    setPosition(u);
    ranks.forEach(rank => {
      const clip = clips.current[rank];
      if (!clip) return;
      const nextTime = encodedTime(position.current, clip.duration, sample.views[rank].frames ?? 0);
      if (nextTime !== null) clip.currentTime = nextTime;
    });
  }, [sample.views, setPosition]);

  useEffect(() => {
    if (event?.temporal.state === 'AVAILABLE') {
      pause();
      seek(event.temporal.start);
    }
  }, [event, eventSelection, pause, seek]);

  const onReady = (rank: Rank, value: boolean) => {
    setReady(previous => ({...previous, [rank]: value}));
    if (!value) pause();
    const video = clips.current[rank];
    if (value && video) {
      const time = encodedTime(position.current, video.duration, sample.views[rank].frames ?? 0);
      if (time !== null) video.currentTime = time;
    }
  };

  const leader = ready.rank0 ? 'rank0' : 'rank1';
  const canPlay = ready.rank0 || ready.rank1;
  const startPlayback = async () => {
    const primary = clips.current[leader];
    if (!primary || !Number.isFinite(primary.duration) || primary.duration <= 0) return;
    const attempt = ++playAttempt.current;
    const start = position.current >= 1 ? 0 : position.current;
    seek(start);
    setPlayError(false);
    try {
      await Promise.all(ranks.map(rank => {
        const clip = clips.current[rank];
        if (!clip || !ready[rank]) return;
        clip.playbackRate = clip.duration / primary.duration;
        return clip.play();
      }));
      if (attempt === playAttempt.current) setPlaying(true);
    } catch {
      if (attempt !== playAttempt.current) return;
      pause();
      setPlayError(true);
    }
  };

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const update = () => {
      const primary = clips.current[leader];
      if (!primary || !Number.isFinite(primary.duration) || primary.duration <= 0) {
        pause();
        return;
      }
      if (primary.ended) {
        pause();
        seek(1);
        return;
      }
      setPosition(primary.currentTime / primary.duration);
      frame = requestAnimationFrame(update);
    };
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [leader, pause, playing, seek, setPosition]);

  useEffect(() => () => {
    playAttempt.current += 1;
  }, []);

  const activeRank = ready[stepRank] ? stepRank : leader;
  const interval = event?.temporal.state === 'AVAILABLE' ? event.temporal : null;
  const showPoint = event ? intervalContains(event.temporal, progress) : false;

  return <div className="ra-player">
    <div className="ra-player-controls">
      <div className="ra-player-buttons">
        <Button variant="primary" onClick={() => {if (playing) pause(); else void startPlayback();}} disabled={!canPlay}>
          {playing ? <Pause size={16}/> : <Play size={16}/>}
          {playing ? 'Tạm dừng' : 'Phát'}
        </Button>
        <Button aria-label="Lùi một khung" disabled={!canPlay} onClick={() => {pause();seek(frameProgress(progress, sample.views[activeRank].frames ?? 0, -1));}}><SkipBack size={16}/></Button>
        <Button aria-label="Tiến một khung" disabled={!canPlay} onClick={() => {pause();seek(frameProgress(progress, sample.views[activeRank].frames ?? 0, 1));}}><SkipForward size={16}/></Button>
        <label className="ra-step-label">Bước khung theo
          <select value={activeRank} disabled={!canPlay} onChange={event => setStepRank(event.target.value as Rank)}>
            {ranks.map(rank => <option key={rank} value={rank} disabled={!ready[rank]}>{rankLabel[rank]}</option>)}
          </select>
        </label>
      </div>
      <label className="ra-progress-label" htmlFor="ra-progress">Tiến độ clip <strong>{number(progress * 100)}%</strong></label>
      <div className="ra-progress">
        {interval && <span className={'ra-interval ra-contact--' + channel} aria-hidden="true" style={{left: interval.start * 100 + '%', width: (interval.end - interval.start) * 100 + '%'}}/>}
        <input id="ra-progress" type="range" min="0" max="1" step="0.001" value={progress}
          aria-valuetext={number(progress * 100) + '% tiến độ clip'} disabled={!canPlay}
          onChange={event => {pause();seek(Number(event.target.value));}}/>
      </div>
      {playError && <p role="status">Chưa phát được video. Bạn vẫn có thể thử kéo thanh tiến độ hoặc tải lại bản ghi.</p>}
      <p>Hai clip dùng chung tỷ lệ phát 0–100% theo độ dài bản mã hóa. Đồng bộ vật lý và quy đổi khoảng nhãn sang giây nguồn chưa được xác minh.</p>
      {interval && <p className="ra-event-interval">Khoảng {channelLabel[channel].toLowerCase()} · {number(interval.start * 100)}–{number(interval.end * 100)}%</p>}
    </div>
    <div className="ra-paired">
      {ranks.map(rank => <Clip key={rank} rank={rank} sampleId={sample.sample_id} view={sample.views[rank]} progress={progress}
        channel={channel} event={event} showPoint={showPoint && canPlay} register={register} onReady={onReady}/>)}
    </div>
  </div>;
}
