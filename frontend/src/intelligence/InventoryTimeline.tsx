import { useEffect, useId, useRef, useState } from 'react';
import { Bell, CircleCheck, FileText, Pause, Play, RotateCcw, StepBack, StepForward } from 'lucide-react';
import { Button, Status } from '../ui/primitives';
import type { Replay, Slot } from './api';
import { amount, availability, dateLabel, describeSlot, factors, horizonLabel, pad, pct, resultLabel } from './format';

const slots = Array.from({ length: 16 }, (_, i) => i + 6);
const recovery = (t: Slot) => t.events.includes('AVAILABILITY_RECOVERED');
const shade = (v: Slot) => v.status === 'IN_STOCK' ? 'in' : v.status === 'OUT_OF_STOCK' ? 'out' : 'gap';

export function Timeline({ rows, threshold, seek, cursor, riskLabels }: {
  rows: Slot[]; threshold: number; seek: (h: number) => void; cursor?: number; riskLabels?: readonly string[];
}) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(520);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => setHover(null), [rows]);
  const label = useId();
  useEffect(() => {
    const box = new ResizeObserver(([entry]) => setWidth(Math.max(250, Math.floor(entry.contentRect.width))));
    box.observe(root.current!);
    return () => box.disconnect();
  }, []);
  const left = 35, right = 6, plot = width - left - right, column = plot / 16;
  const x = (i: number) => left + (i + .5) * column;
  const maxSales = Math.max(...rows.map(t => t.sale ?? 0));
  const limit = maxSales > 0 ? Math.ceil(maxSales * 100) / 100 : 1;
  const maxRisk = Math.max(.5, ...rows.map(t => Math.ceil((t.score ?? 0) * 2) / 2));
  const y = (v: number) => 204 - v / maxRisk * 79;
  const active = cursor === undefined ? rows.length - 1 : cursor - 6;
  const selected = hover !== null && rows[hover] ? hover : active;
  const point = rows[selected];
  const describe = (t: Slot) => describeSlot(t, riskLabels?.[t.hour - 6]);
  const reference = rows.some(t => t.score !== null);
  const w = Math.max(5, column * .54);
  return <div className="ri-plot" ref={root}>
    <svg width="100%" height="253" viewBox={'0 0 ' + width + ' 253'} role="img" aria-labelledby={label}>
      <title id={label}>Mức bán chuẩn hóa, trạng thái hàng và rủi ro theo giờ. {describe(point)}</title>
      <rect x={left + rows.length * column} width={(16 - rows.length) * column} y="10" height="213" className="ri-future"/>
      <rect x={left + selected * column} width={column} y="10" height="213" className="ri-cursor"/>
      {rows.map((t, i) => t.status !== 'IN_STOCK' &&
        <rect key={t.hour} x={left + column * i} width={column + .3} y="10" height="213" className={'ri-interval ' + shade(t)}/>)}
      {[0, 1].map(k => <g key={k}>
        <path className="ri-rule" d={'M' + left + ' ' + (100 - 80 * k) + 'h' + plot}/>
        <text x={left - 6} y={104 - 80 * k} textAnchor="end">{amount(k * limit)}</text>
        <path className="ri-rule" d={'M' + left + ' ' + y(k * maxRisk) + 'h' + plot}/>
        <text x={left - 6} y={4 + y(k * maxRisk)} textAnchor="end">{pct(k * maxRisk)}</text>
      </g>)}
      {reference && <path d={'M' + left + ' ' + y(threshold) + 'h' + column * rows.length} className="ri-threshold"/>}
      {rows.map((t, i) => {
        const before = rows[i - 1]?.score;
        const height = t.sale ? Math.max(1, 80 * t.sale / limit) : 0;
        return <g key={t.hour}>
          <rect x={x(i) - w / 2} width={w} y={100 - height} height={height} rx="2" className="ri-sale"/>
          {t.score !== null && <>
            {before != null && <line className="ri-line" x1={x(i - 1)} y1={y(before)} x2={x(i)} y2={y(t.score)}/>}
            <circle className={t.above ? 'ri-hit' : 'ri-dot'} cx={x(i)} cy={y(t.score)} r={t.above ? 4 : 3.2}/>
            {t.alert && <Bell x={x(i) - 7} y={y(t.score) - 22} width={14} height={14} className="ri-bell"/>}
          </>}
          {t.alert && t.score === null && <Bell x={x(i) - 7} y="161" width={14} height={14} className="ri-bell"/>}
          <rect className={'ri-band ' + shade(t)} x={left + i * column + .7} y="214" width={column - 1.4} height="9" rx="2"/>
          {recovery(t) && <CircleCheck x={x(i) - 7} y="211" width={14} height={14} className="ri-return"/>}
          {shade(t) === 'out' && t.duration === 1 &&
            <text x={x(i)} y="147" textAnchor="middle" className="ri-out-text">{column > 20 ? 'Hết' : '×'}</text>}
          {shade(t) === 'gap' && <text x={x(i)} y="172" textAnchor="middle">?</text>}
        </g>;
      })}
      {slots.map((h, i) => (column >= 20 || i % 2 === 0 || i === selected && i === 15) &&
        <text key={h} x={x(i)} y="242" textAnchor="middle" className={i === selected ? 'ri-now' : ''}>{pad(h)}</text>)}
    </svg>
    <div className="ri-hour-targets" style={{ left, right }} onMouseLeave={() => setHover(null)}>
      {slots.map((h, i) => <button type="button" key={h} aria-label={rows[i] ? describe(rows[i]) : 'Tua đến ô ' + pad(h) + 'h'}
        onMouseMove={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
        onClick={() => { setHover(null); seek(h); }} aria-current={i === active ? 'time' : undefined}/>)}
    </div>
    <p className="ri-readout">{selected < active && <strong>Ô trước · </strong>}
      {selected > active && <strong>Hậu kiểm · </strong>}{describe(point)}</p>
  </div>;
}

type Props = {
  hour: number; playing: boolean; speed: number; atStart: boolean; atEnd: boolean;
  play: () => void; seek: (hour: number) => void; step: (delta: number) => void;
  setSpeed: (value: number) => void;
};

export function ReplayBar({ hour, playing, speed, atStart, atEnd, play, seek, step, setSpeed }: Props) {
  return <div className="ri-playback" role="group" aria-label="Điều khiển phát lại">
      <Button aria-label="Lùi một giờ" disabled={atStart} onClick={() => step(-1)}><StepBack size={16}/></Button>
      <Button variant="primary" aria-label={playing ? 'Tạm dừng' : atEnd ? 'Phát từ đầu' : 'Phát lại'}
        aria-pressed={playing} onClick={play}>
        {playing ? <Pause size={17}/> : atEnd ? <RotateCcw size={17}/> : <Play size={17}/>}
      </Button>
      <Button aria-label="Tiến một giờ" disabled={atEnd} onClick={() => step(1)}><StepForward size={16}/></Button>
      <input type="range" aria-label="Tua theo giờ" min={6} max={21} step={1} value={hour}
        aria-valuetext={pad(hour) + 'h đến ' + pad(hour + 1) + 'h'}
        onChange={event => seek(Number(event.target.value))}/>
      <strong>{pad(hour)}–{pad(hour + 1)}h</strong>
      <select aria-label="Tốc độ phát" value={speed} onChange={event => setSpeed(Number(event.target.value))}>
        {[.5, 1, 2, 4].map(v => <option key={v} value={v}>{v}×</option>)}
      </select>
    </div>;
}

export function InventoryTimeline({ data, seek, evidence, follow, back }: {
  data: Replay; seek: (h: number) => void; evidence: () => void;
  follow: (date: string, hour: number) => void;
  back: { date: string; hour: number; go: () => void } | null;
}) {
  const { scope, timeline, snapshot, behavior } = data;
  const forecast = data.forecasts.find(f => f.horizon === scope.horizon)!;
  const active = timeline.at(-1)!;
  const observed = data.followUp;
  const stock = snapshot.value;
  const noScore = snapshot.observation.lineage.split === 'train' ? 'Dự báo chỉ có ở tập đánh giá từ ngày 26/06.'
    : stock !== 'IN_STOCK' ? 'Chỉ dự báo khi đang có hàng.'
      : scope.horizon === 16 ? 'Dự báo ngày sau được lập vào cuối ô 21h.'
        : 'Không đủ ô trong ngày cho khoảng dự báo này.';
  return <section className="ri-sheet ri-main" aria-label="Diễn biến hàng hóa">
    <header className="ri-row">
      <div className="ri-inline">
        <h2>SKU {scope.product}</h2>
        <Status tone={stock === 'IN_STOCK' ? 'success' : stock === 'OUT_OF_STOCK' ? 'danger' : 'warning'}>
          {availability(stock)}{recovery(active) ? ' trở lại' : ''}</Status>
        <span>Nhóm {scope.category}</span>
      </div>
      <Button variant="ghost" onClick={evidence}><FileText size={15}/>Bằng chứng</Button>
    </header>
    <div className="ri-values">
      <div><span>Mức bán lũy kế</span><b>{amount(behavior.today)}</b></div>
      <div><span>Ô hết hàng</span><b>{data.history.at(-1)!.out}<small> / {timeline.length}</small></b></div>
      <div><span>{horizonLabel(scope.horizon)}</span>
        <b className={active.above ? 'ri-above' : ''}>{pct(active.score)}</b></div>
    </div>
    <div className="ri-legend">
      <span><i className="ri-l-sale"/>Bán chuẩn hóa</span>
      <span><i className="ri-l-risk"/>Rủi ro</span>
      <span><i className="ri-l-threshold"/>Ngưỡng {pct(forecast.threshold)}</span>
      <span><Bell size={13}/>Cảnh báo 3 giờ</span>
      <span><i className="ri-l-out"/>Hết hàng</span>
      <span><CircleCheck size={13}/>Có lại</span>
    </div>
    <Timeline rows={timeline} threshold={forecast.threshold} seek={seek}/>
    <p className="ri-caption">
      {forecast.score == null ? noScore : 'Dự báo dùng dữ liệu đến cuối ô ' + pad(scope.hour) + 'h.'}
      {forecast.outcome && <strong> Hậu kiểm · {resultLabel(forecast.outcome)}.</strong>}
    </p>
    {back && <Button variant="ghost" onClick={back.go}><RotateCcw size={14}/>
      Về dự báo {dateLabel(back.date)} · ô {pad(back.hour)}h</Button>}
    {scope.review && observed && observed.length > 0 && <section className="ri-follow" aria-label="Nhãn sau dự báo">
      <div className="ri-row"><strong>{dateLabel(observed[0].date)} · Nhãn sau dự báo</strong>
        <span>{active.above ? 'Đạt' : 'Dưới'} ngưỡng {pct(forecast.threshold)}</span></div>
      <div className="ri-outcomes">{observed.map(v =>
        <button key={v.hour} className={v.status === 'OUT_OF_STOCK' ? 'ri-empty-slot' : ''}
          aria-label={'Đối chiếu ô ' + pad(v.hour) + 'h · ' + availability(v.status)}
          title={v.reference + ' · Bán chuẩn hóa ' + amount(v.sale)} onClick={() => follow(v.date, v.hour)}>
          <span>{pad(v.hour)}–{pad(v.hour + 1)}h</span>
          <strong>{availability(v.status)}</strong>
        </button>)}</div>
      <span>Chọn một ô để mở quan sát và bản ghi nguồn tương ứng.</span>
    </section>}
    {data.explanation && <details className="ri-table-toggle ri-explain">
      <summary>Vì sao mô hình dự báo rủi ro {pct(forecast.score)}?</summary>
      <dl>{factors(data.explanation).map(v => <div key={v.label}>
        <dt>{v.label}</dt><dd>{v.value}</dd><dd>{v.direction} · {v.change}</dd>
      </div>)}</dl>
      <p>Ba đóng góp lớn nhất theo độ lớn tuyệt đối của TreeSHAP, tính bằng log-odds.
        Dấu cộng làm tăng điểm so với mức nền của mô hình. Các mối liên hệ này chưa chứng minh nguyên nhân.</p>
    </details>}
    <details className="ri-table-toggle">
      <summary>Bảng từng giờ và mốc chuyển trạng thái</summary>
      <div className="ri-scroll"><table>
        <thead><tr><th>Ô giờ</th><th>Hàng</th><th>Bán</th><th>Rủi ro</th>{scope.review && <th>Hậu kiểm</th>}</tr></thead>
        <tbody>{timeline.map(t => <tr key={t.hour}>
          <th><button onClick={() => seek(t.hour)}>{pad(t.hour)}h{t.alert && <Bell size={12}/>}</button></th>
          <td>{recovery(t) ? 'Có lại' : availability(t.status)}{t.leftCensored ? ' (*)' : ''}</td>
          <td>{amount(t.sale)}</td><td>{pct(t.score)}</td>{scope.review && <td>{resultLabel(t.outcome)}</td>}
        </tr>)}</tbody>
      </table></div>
      {timeline.some(t => t.leftCensored) && <p>(*) Không biết thời điểm bắt đầu đợt hết hàng.</p>}
      <p>Màu xám và dấu hỏi biểu thị ô thiếu hoặc chưa rõ. Ô bên phải mốc phát chưa được mở.</p>
    </details>
  </section>;
}
