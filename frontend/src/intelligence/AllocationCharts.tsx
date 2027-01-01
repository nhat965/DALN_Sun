import { useEffect, useId, useRef, useState } from 'react';
import { Bell, CheckCircle2, CircleAlert, Clock3, FileSearch, Info } from 'lucide-react';
import { Button, Status } from '../ui/primitives';
import type { Evidence } from '../types-ui';
import { AllocationFactors } from './AllocationFactors';
import { AllocationOrder } from './AllocationOrder';
import { Timeline } from './InventoryTimeline';
import type { Slot } from './api';
import { checksBeforeDecision, nextPlannedRelease, policyLabel, qualifiedOrigins, reasons, type Allocation, type AllocationResult, type Decision, type Outcome } from './allocationApi';
import { amount, availability, dateLabel, pad, pct } from './format';
import { allocationRates, historicalShare, riskFormatter } from './allocationRates';

export const slotLabel = (hour: number) => pad(hour) + '–' + pad(hour + 1) + 'h';
export const reasonText = (d: Decision) => d ? reasons[d.reason] : 'Ngoài kỳ dự báo';
export const outcomeText = (o: Outcome) => o ? reasons[o.status] : 'Chưa hậu kiểm';

function StepChart({ a, hour, seek }: { a: Allocation; hour: number; seek: (h: number) => void }) {
  const element = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(380);
  const [hover, setHover] = useState<number | null>(null);
  const label = useId();
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(220, Math.floor(entry.contentRect.width))));
    observer.observe(element.current!);
    return () => observer.disconnect();
  }, []);
  const left = 24, right = 2, column = (width - left - right) / 13;
  const x = (i: number) => left + column*i;
  const y = (count: number) => 106 - count*9;
  const line = (series: number[]) => series.map((v, i) =>
    (i === 0 ? 'M' + x(i) + ' ' : 'V') + y(v) + 'H' + x(i + 1)).join('');
  const cursor = Math.min(12, hour-6);
  const i = hover ?? cursor;
  const p = a.curve[i];
  const planned = a.plan ?? a.curve.map(c => c.released);
  return <div className="al-step" ref={element}>
    <svg width="100%" height="135" viewBox={'0 0 ' + width + ' 135'} role="img" aria-labelledby={label}>
      <title id={label}>{a.policy} · Đã dùng {a.used} trong {a.released} lượt được cấp đến ô {pad(hour)}h</title>
      <rect className="ri-future" x={x(cursor+1)} y={9} width={column*(12-cursor)} height={98}/>
      <rect className="ri-cursor" x={x(i)} y={9} width={column} height={98}/>
      {[0, 5, 10].map(n => <g key={n}>
        <path className="ri-rule" d={'M'+left+' '+y(n)+'H'+x(13)}/>
        <text x={left-6} y={y(n)+4} textAnchor="end">{n}</text>
      </g>)}
      <path className="al-spent-area" d={line(a.curve.map(c => c.used))+'V106H'+left+'Z'}/>
      <path className="al-used" d={line(a.curve.map(c => c.used))}/>
      <path className="al-allowance" d={line(planned)}/>
      {a.curve.map((c, j) => c.used > c.before && <circle key={c.hour} cx={x(j+.5)}
        cy={y(c.used)} r={j === i ? 4 : 2.8} className="al-spent-dot"/>)}
      {Array.from({ length: 13 }, (_, j) => (column >= 22 || j % 2 === 0) &&
        <text key={j} className={i === j ? 'ri-now' : ''} x={x(j+.5)} y={125} textAnchor="middle">{pad(j + 6)}</text>)}
    </svg>
    <div style={{ left, right }} className="al-step-targets" onMouseLeave={() => setHover(null)}>
      {Array.from({ length: 13 }, (_, j) => <button key={j} type="button" aria-label={a.policy + ' · Tua đến ô ' +
        slotLabel(j+6) + (a.curve[j] ? ', đã dùng ' + a.curve[j].used : '')} onFocus={() => setHover(j)}
        onMouseMove={() => setHover(j)} onBlur={() => setHover(null)} onClick={() => { setHover(null); seek(j+6); }}/>)}
    </div>
    <p className="al-readout"><strong>{slotLabel(i+6)}</strong> · {p ?
      <>{p.used > p.before ? 'Cấp thêm '+(p.used-p.before)+' việc' : 'Không cấp thêm'} · Đã dùng {p.used}/{p.released} lượt mở</> :
      planned[i] != null ? 'Dự kiến mở ' + planned[i] + ' lượt lũy kế' : 'Chờ điểm ở ô này'}</p>
  </div>;
}

export function BudgetCard({ a, data, index, select, seek }: {
  a: Allocation; data: AllocationResult; index: number; select: (sku: number, h: number) => void;
  seek: (hour: number) => void;
}) {
  const { product, hour } = data.scope;
  const total = data.review?.totals[index];
  return <section className={'ri-sheet al-budget al-side-'+index} aria-label={'Phân bổ '+a.policy}>
    <div className="ri-row">
      <h2><span className="al-code">{a.policy}</span>{policyLabel[a.policy]}</h2>
      <span className="al-remaining">{a.exhaustedAt ? 'Hết lượt ở ô '+pad(a.exhaustedAt)+'h' : 'Còn '+a.remaining+' lượt'}</span>
    </div>
    <div className="al-budget-numbers"><strong>{a.used}<small> / 10</small></strong>
      <div><span>lượt đã dùng</span><span>{a.released} lượt đã mở · {10 - a.released} lượt giữ lại</span></div>
    </div>
    <StepChart a={a} hour={hour} seek={seek}/>
    <div className="al-jobs" aria-label={'SKU được cấp lượt theo '+a.policy}>
      {!a.work.length && <span>Chưa cấp việc trong ngày.</span>}
      {a.work.map(w => <button type="button" key={w.workItemId} title={'SKU ' + w.product + ' · ' + slotLabel(w.hour) +
        ' · ' + allocationRates({ score: w.score, decisions: [w] }, w.threshold).score + (w.outcome ? ' · ' + outcomeText(w.outcome) : '')}
        aria-label={a.policy+' · SKU '+w.product+' ở ô '+slotLabel(w.hour)+' · Biết tại '+pad(w.hour+1)+'h' + (w.outcome ? ' · '+outcomeText(w.outcome) : '')}
        aria-pressed={w.product === product && hour === w.hour}
        onClick={() => select(w.product, w.hour)} data-outcome={w.outcome?.status}>
        <span>{pad(w.hour)}h</span> {w.product}
        {w.outcome && <em>{w.outcome.status === 'EARLY' ? 'Sớm' : w.outcome.status === 'NEAR' ? 'Sát' : outcomeText(w.outcome)}</em>}
      </button>)}
    </div>
    {a.policy === 'P2' && !a.fallback && <details className="al-basis">
      <summary>Vì sao mở {a.released} lượt đến ô {pad(Math.min(hour,18))}h?</summary>
      <p>Đến ô này, tổng điểm đạt ngưỡng của tuần trước, cộng 1 cho mỗi ô, chiếm
        {' '}{historicalShare(data.prior.mass, hour, a.released)} cả ngày.
        Nhân tỷ trọng chưa làm tròn với 10, rồi làm tròn lên. Lượt chưa dùng chuyển sang ô tiếp theo.</p>
    </details>}
    {a.policy === 'P3' && !a.fallback && <details className="al-basis">
      <summary>Khi nào P3 giữ lượt?</summary>
      <p>Với mỗi SKU mỗi ngày của tuần trước, lấy điểm cao nhất sau ô này. Khi còn r lượt,
        P3 dùng điểm đứng thứ 7 × r làm mức yêu cầu, tối thiểu bằng ngưỡng tuần.
        Mức này được tính lại sau mỗi lần cấp và bằng ngưỡng tuần ở ô 18h.</p>
    </details>}
    {a.fallback && <p className="ri-caption">Lịch sử chưa đủ tín hiệu. Đã dùng lịch chia đều ({a.fallback}).</p>}
    {total && <p className="al-totals">Cả ngày · <b>{total.counts.EARLY} sớm</b> · {total.counts.NEAR} sát giờ · {total.counts.FALSE} sai
      {total.exhaustedAt !== null ? ' · Hết lượt ở ô '+pad(total.exhaustedAt)+'h' : ' · Còn '+(10-total.used)+' lượt'}</p>}
  </section>;
}

function detail(data: AllocationResult): Evidence {
  const { scope: s, allocations, prior } = data;
  const obs = data.timeline[s.hour-6];
  const display = allocationRates(obs, s.threshold);
  const issued = allocations.flatMap(a => a.work.filter(w => w.product === s.product && w.hour === s.hour));
  return {
    title: 'Cửa hàng ' + s.store + ' · SKU ' + s.product, source: 'FreshRetailNet-50K · train · RESEARCH_ONLY',
    classification: 'real', summary: 'Dữ liệu công khai theo ô giờ. Điểm là xác suất ước tính. Lượt kiểm tra không giao cho nhân viên.',
    facts: [
      { label: 'Nguồn', value: obs.reference + ' · ' + s.asOf.replace('T', ' ') },
      { label: 'Trạng thái', value: availability(obs.state) + ' · Mức bán ' + amount(obs.sale) },
      { label: 'Rủi ro 3 giờ', value: display.score + ' · Ngưỡng ' + display.threshold },
      { label: 'Tuần trước', value: prior.signals + ' tín hiệu đạt ngưỡng · ' + prior.daySkus + ' cặp ngày và SKU' },
      ...allocations.map((a, i) => ({ label: a.policy + ' · ' + policyLabel[a.policy],
        value: reasonText(obs.decisions[i]) + ' · Đã dùng ' + a.used + '/10' })),
      { label: 'Mô hình', value: s.modelVersion }, { label: 'Chính sách', value: data.policyVersion },
    ],
    raw: { observation: obs, atOrigin: data.originSummary, issued, prior, policyVersion: data.policyVersion, model: s.modelSha256,
      protocol: data.protocolSha256, checksum: data.positionChecksum, release: data.release },
  };
}

export function DecisionLabel({ item }: { item: Decision }) {
  return <span className="al-decision" data-reason={item?.reason}>{reasonText(item)}</span>;
}

function explain(d: Decision, a: Allocation, data: AllocationResult, floor: string) {
  if (!d) return 'Đã qua ô 18h, không còn đủ ba ô để dự báo trong ngày.';
  const { hour, threshold } = data.scope;
  const used = d.before;
  switch (d.reason) {
    case 'DEFERRED': return a.plan === null ?
      'Còn ' + (10 - used) + ' lượt khi xét SKU. Điểm thấp hơn mức ' + floor +
      ' cần để dùng lượt kế tiếp. P3 chưa ấn định ô mở lượt.' :
      'Đã dùng cả ' + used + ' lượt đang mở. Khi có lượt mới, SKU được xếp hạng lại nếu vẫn đủ điều kiện.';
    case 'ISSUED': return 'Cấp lượt thứ ' + d.after + ' trong ngày' + (a.plan === null ? ' với mức yêu cầu ' + floor : '') + '.';
    case 'COOLDOWN': {
      const previous = [...a.work].reverse().find(w => w.product === data.scope.product && w.hour < hour);
      return previous ? 'Đã báo ở ô ' + pad(previous.hour) + 'h. ' + (a.remaining === 0 ?
        'Ngân sách hôm nay cũng đã hết.' : previous.hour + 3 <= 18 ?
        'Xét lại từ ô ' + pad(previous.hour + 3) + 'h hoặc sau khi có lại hàng.' :
        'Chỉ xét lại trong ngày nếu hàng có lại trước khi đóng kỳ dự báo.') : 'Đã có cảnh báo còn hạn.';
    }
    case 'EXHAUSTED': return 'Đã dùng đủ 10 lượt trước khi xét SKU này.';
    case 'UNAVAILABLE': return 'Nhãn nguồn cho biết đã hết hàng tại ô này.';
    case 'BELOW_THRESHOLD': return 'Chưa đạt ngưỡng ' + pct(threshold) + ' của tuần.';
    default: return 'Chưa có đủ thông tin để cấp việc.';
  }
}

function EarlierChecks({ data, side, inspect, pause }: {
  data: AllocationResult; side: number; inspect: (sku: number, hour: number) => void; pause: () => void;
}) {
  const context = checksBeforeDecision(data, side);
  if (!context) return null;
  const { kind, checks } = context;
  const { policy } = data.allocations[side];
  const { product, hour } = data.scope;
  const first = checks[0];
  const title = kind === 'suppressed' ? 'Xem lượt đang chặn trùng' :
    kind === 'same' ? 'Xem '+checks.length+' lượt đã cấp cùng ô' : 'Xem lượt gần nhất ở ô '+pad(first.hour)+'h';
  const score = data.timeline[hour-6].score;
  const formatScore = riskFormatter([...checks.map(w => w.score), ...(score === null ? [] : [score])]).format;
  const tied = kind === 'same' && checks.some(w => w.score === score);
  return <details className="al-peer" key={data.positionChecksum} onToggle={e => { if (e.currentTarget.open) pause(); }}>
    <summary>{policy} · {title}</summary>
    <div>
      {kind === 'prior' && <p>Không cấp thêm lượt trong ô này. Lượt gần nhất đã dùng ở ô trước đó.</p>}
      {kind === 'same' && score !== null && <p>Trước khi xét SKU {product} ({formatScore(score)}),
        {' '}{policy} đã cấp các lượt dưới đây trong ô {pad(hour)}h.
        {tied && ' Khi bằng điểm, mã SKU nhỏ hơn được xét trước.'}</p>}
      {checks.map(w => <button type="button" key={w.workItemId}
        onClick={() => inspect(w.product, w.hour)}>
        <span>Lượt {w.used} · <b>SKU {w.product}</b> · {pad(w.hour)}h</span>
        <span>{formatScore(w.score)}{data.review && w.outcome &&
          <> · <b data-result={w.outcome.status}>{outcomeText(w.outcome)}</b></>}</span>
      </button>)}
      <p>Chọn lượt để mở căn cứ khi cấp.{kind === 'same' && data.review && ' Kết quả chỉ dùng khi hậu kiểm.'}</p>
    </div>
  </details>;
}

function ReleaseLink({ decision, allocation, hour, seek }: {
  decision: Decision; allocation: Allocation; hour: number; seek: (hour: number) => void;
}) {
  const next = nextPlannedRelease(allocation.plan, hour, decision);
  if (!next) return null;
  return <button type="button" className="ri-link al-next" onClick={() => seek(next.hour)}>
    Tới ô {slotLabel(next.hour)} · {allocation.policy} mở thêm {next.extra} lượt
  </button>;
}

function OriginTrace({ data, select }: { data: AllocationResult; select: (sku: number, hour: number) => void }) {
  const { product, hour, policy, compare, threshold } = data.scope;
  const rows = qualifiedOrigins(data);
  if (rows.length < 2) return null;
  return <details className="al-trace">
    <summary>{rows.length} lần SKU {product} đạt ngưỡng đến ô {pad(Math.min(18, hour))}h</summary>
    <p>Lượt đã dùng tại cửa hàng trước → sau khi xét riêng SKU này. Chọn ô để xem lại quyết định.</p>
    <div className="al-trace-head" aria-hidden="true">
      <span>Ô · Điểm</span><span>{policy}</span><span>{compare}</span>
    </div>
    {rows.map(row => {
      const score = allocationRates(row, threshold).score;
      const labels = row.decisions.map((d,i) => (i ? compare : policy)+' '+reasonText(d)+', từ '+d?.before+' đến '+d?.after+' lượt');
      return <button className="al-trace-row" type="button" key={row.hour}
        aria-label={'Ô '+slotLabel(row.hour)+' · '+score+' · '+labels.join(' · ')}
        aria-current={hour === row.hour ? 'time' : undefined} onClick={() => select(product, row.hour)}>
        <span><b>{pad(row.hour)}h</b><small>{score}</small></span>
        {row.decisions.map((d,i) => <span key={i}><DecisionLabel item={d}/><small>{d?.before} → {d?.after}</small></span>)}
      </button>;
    })}
  </details>;
}

function ResultAtOrigin({ data, select }: {
  data: AllocationResult; select: (sku: number, h: number) => void;
}) {
  const { scope: s, timeline, review } = data;
  const current = timeline[s.hour-6];
  const chosen = current.decisions.flatMap((d,i) => d?.reason === 'ISSUED' ? [data.allocations[i].policy] : []);
  if (!review) return chosen.length ? <div className="al-outcome"><Clock3 size={16}/>
    <span>Đang chờ nhãn các ô {pad(s.hour+1)}h đến {pad(s.hour+3)}h. Xem kết quả trong Hậu kiểm.</span>
  </div> : null;
  const outcome = current.outcome;
  if (!outcome) return null;
  const { status, lead } = outcome;
  const code = chosen.length ? status : 'UNISSUED';
  const Icon = code === 'FALSE' ? CircleAlert : code === 'EARLY' ? CheckCircle2 : code === 'NEAR' ? Clock3 : Info;
  const label = chosen.length ? chosen.join(' và ') + ' · ' + reasons[status] : 'Không cấp lượt ở ô này';
  const later = review.episodes.find(ep => ep.start > s.hour + 3);
  const others = review.checks.filter(x => x.product === s.product && x.hour !== s.hour);
  return <div className="al-outcome" data-status={code}>
    <Icon size={16}/>
    <div><b>{label}</b>
      <p>{status === 'INCOMPLETE' || status === 'PENDING' ? 'Chưa đủ nhãn để kết luận.' : lead ?
        'Hết ở ô ' + pad(s.hour + lead) + 'h. ' + (lead === 1 ? 'Không còn ô trọn vẹn ở giữa.' :
          'Còn ' + (lead - 1) + ' ô trọn vẹn ở giữa.') :
        'Không hết trong các ô ' + pad(s.hour+1) + 'h đến ' + pad(s.hour+3) + 'h.' +
          (later ? ' Nhãn ở ô ' + pad(later.start) + 'h nằm ngoài kỳ.' : '')}</p>
      {others.map(x => <button type="button" className="ri-link" key={x.hour}
        onClick={() => select(s.product, x.hour)}>
        {x.decisions.flatMap((d,i) => d.reason === 'ISSUED' ? [data.allocations[i].policy] : []).join(' và ')}
        {' · Ô ' + pad(x.hour) + 'h · ' + reasons[x.outcome.status]}
      </button>)}
    </div>
  </div>;
}

export function ProductPanel({ data, select, inspect, back, evidence, toggleView, returnToChanges, pause }: {
  inspect: (sku: number, h: number) => void;
  back?: { product: number; hour: number; visit: () => void };
  pause: () => void; toggleView: () => void; returnToChanges?: () => void;
  data: AllocationResult; select: (sku: number, h: number) => void; evidence: (item: Evidence) => void;
}) {
  const { scope: s, timeline, review, allocations } = data;
  const rates = timeline.map(item => allocationRates(item, s.threshold));
  const display = rates[s.hour - 6];
  const preceding = data.originSummary?.preceding;
  const current = timeline[s.hour-6];
  const slots: Slot[] = timeline.map(v => ({ hour: v.hour, sale: v.sale, status: v.state, duration: v.duration,
    quality: 'PUBLISHER_LABEL', leftCensored: v.hour === 6 && v.state === 'OUT_OF_STOCK', episode: null,
    events: v.events, alert: v.decisions.some(d => d?.reason === 'ISSUED'), alertHorizon: 3,
    score: v.score, above: v.score !== null && v.score >= Math.fround(s.threshold), outcome: null }));
  return <section className="ri-sheet al-product ri-main" aria-label="Căn cứ của SKU">
    <header className="ri-row">
      <div className="ri-inline">
        <h2>SKU {s.product}</h2>
        <Status tone={current.state === 'IN_STOCK' ? 'success' : current.state === 'OUT_OF_STOCK' ? 'danger' : 'warning'}>{availability(current.state)}</Status>
      </div>
      <Button variant="ghost" onClick={() => evidence(detail(data))}><FileSearch size={15}/>Bằng chứng</Button>
    </header>
    {back && <button type="button" className="ri-link al-back-origin" onClick={back.visit}>
      Về SKU {back.product} · Ô {slotLabel(back.hour)}
    </button>}
    <div className="al-context">{dateLabel(s.date)} · {slotLabel(s.hour)} · Biết tại {pad(s.hour+1)}h</div>
    <div className="ri-values" data-expanded={display.expanded}>
      <div><span>Mức bán</span><b>{amount(current.sale)}</b></div>
      <div><span>Rủi ro 3 ô</span><b>{display.score}</b></div>
      <div><span>Ngưỡng</span><b>{display.threshold}</b></div>
    </div>
    {display.expanded && <p className="ri-caption">Hiển thị thêm chữ số để phân biệt điểm và mức xét cấp lượt.</p>}
    {allocations.map((a, i) => <div className={'al-why al-side-'+i} key={a.policy}>
      <b className="al-code">{a.policy}</b>
      <div><DecisionLabel item={current.decisions[i]}/>
        {current.decisions[i]?.rank && <span> · Hạng {current.decisions[i]?.rank} trong ô</span>}
        <p>{explain(current.decisions[i], a, data, display.floors[i])}</p>
        <EarlierChecks data={data} side={i} inspect={inspect} pause={pause}/>
        <ReleaseLink decision={current.decisions[i]} allocation={a} hour={s.hour} seek={h => select(s.product, h)}/>
      </div>
    </div>)}
    {preceding && <p className="al-precedes">
      Xếp ngay trước · <button type="button" className="ri-link" onClick={() => select(preceding.product, s.hour)}>
        SKU {preceding.product} · Hạng {preceding.rank}
      </button>{' · '}{preceding.reasons.map((reason,i) => allocations[i].policy+' '+reasons[reason].toLowerCase()).join(' · ')}.
    </p>}
    <ResultAtOrigin data={data} select={select}/>
    <AllocationOrder key={data.positionChecksum} frame={data} inspect={inspect} pause={pause}/>
    {current.score !== null && current.score >= Math.fround(s.threshold) &&
      <AllocationFactors key={s.modelVersion + current.reference} frame={data} score={display.score} pause={pause}/>}
    <OriginTrace data={data} select={select}/>
    <div className="ri-row al-navigate">
      <button type="button" className="ri-link" onClick={toggleView}>
        {review ? 'Phát lại đến ô này' : 'Xem kết quả cả ngày'}
      </button>
      {returnToChanges && <button className="ri-link" type="button" onClick={returnToChanges}>Về chênh lệch cả kỳ</button>}
    </div>
    <div className="ri-legend">
      <span><i className="ri-l-sale"/>Bán chuẩn hóa</span><span><i className="ri-l-risk"/>Rủi ro</span>
      <span><i className="ri-l-threshold"/>Ngưỡng</span>
      <span><Bell size={13}/>Được chọn</span><span><i className="ri-l-out"/>Hết hàng</span>
    </div>
    <Timeline rows={slots} threshold={s.threshold} cursor={s.hour} riskLabels={rates.map(r => r.score)}
      seek={h => select(s.product, h)}/>
    {review && <div className="al-episodes">
      <h3>Đợt hết hàng trong ngày</h3>
      {!review.episodes.length && <p>Không có đợt nào theo nhãn nguồn.</p>}
      {review.episodes.map(ep => <div key={ep.start}>
        <button className="ri-link" onClick={() => select(s.product, ep.start)}>
          {pad(ep.start)}h{ep.recovered ? ' · Có lại ở ô '+pad(ep.recovered)+'h' : ' · Đến cuối ngày'}</button>
        {ep.decisions.map((d, i) => <span key={i}>{allocations[i].policy} · {reasons[d.reason]}
          {d.hour !== null && (d.reason === 'EXHAUSTED' ? ' khi xét ô ' : ' ở ô ')+pad(d.hour)+'h'}</span>)}
      </div>)}
    </div>}
  </section>;
}
