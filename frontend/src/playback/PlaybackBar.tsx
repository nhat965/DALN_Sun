import { Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react';
import { speeds, type PlaybackController, type PlaybackSpeed } from './clock';
import './playback.css';

export function PlaybackBar({ controller, label, stamp, detail, sliderStep = 'any' }: {
  controller: Pick<PlaybackController, 'time'|'start'|'end'|'playing'|'speed'|'pause'|'seek'|'step'|'toggle'|'restart'|'setSpeed'>;
  label: string; stamp: string; detail?: string; sliderStep?: number | 'any';
}) {
  const { time, start, end, playing, speed, pause, seek, step, toggle, restart, setSpeed } = controller;
  const disabled = end <= start;
  return <div className="smart-playback">
    <div className="smart-playback-controls" role="group" aria-label={'Điều khiển ' + label}>
      <button type="button" className="smart-playback-primary" disabled={disabled} onClick={toggle}
        aria-label={playing ? 'Tạm dừng' : 'Phát lại'}>{playing ? <Pause aria-hidden size={16}/> : <Play aria-hidden size={16}/>}</button>
      <button type="button" disabled={disabled} onClick={() => step(-1)} aria-label="Lùi một mốc"><SkipBack aria-hidden size={16}/></button>
      <button type="button" disabled={disabled} onClick={() => step(1)} aria-label="Tiến một mốc"><SkipForward aria-hidden size={16}/></button>
      <button type="button" disabled={disabled} onClick={restart} aria-label="Về đầu đoạn"><RotateCcw aria-hidden size={16}/></button>
    </div>
    <label className="smart-playback-scrub">
      <span><b>{stamp}</b>{detail && <small>{detail}</small>}</span>
      <input type="range" aria-label={label} aria-valuetext={stamp} min={start} max={end} step={sliderStep} value={time}
        disabled={disabled} onChange={event => { pause(); seek(event.currentTarget.valueAsNumber); }}/>
    </label>
    <label className="smart-playback-rate">Tốc độ
      <select aria-label={'Tốc độ ' + label} value={speed} disabled={disabled}
        onChange={e => setSpeed(Number(e.currentTarget.value) as PlaybackSpeed)}>
        {speeds.map(rate => <option value={rate} key={rate}>{rate === 0.5 ? '0,5' : rate}×</option>)}
      </select>
    </label>
  </div>;
}
