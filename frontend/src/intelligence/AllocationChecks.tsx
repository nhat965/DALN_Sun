import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '../ui/primitives';
import { reasons, tailKeys, tailLabels, type Tail, type AllocationResult, type ReviewCheck } from './allocationApi';
import { dateLabel, pad } from './format';
import { allocationRates } from './allocationRates';

const filters = ['FALSE','EARLY','NEAR','all'] as const;
const size = 6;
type Filter = typeof filters[number];
type Side = 'both' | 'onlyA' | 'onlyB' | 'all';

function side(item: ReviewCheck): Side {
  const [a, b] = item.decisions.map(d => d.reason === 'ISSUED');
  return a && b ? 'both' : a ? 'onlyA' : 'onlyB';
}

function followUp({ hour, laterOnset, outcome, followUp: tail }: ReviewCheck) {
  if (outcome.status === 'FALSE' && tail) return laterOnset ?
    'Hết ngoài kỳ ở ô ' + pad(laterOnset) + 'h (+' + (laterOnset-hour) + ')' : tailLabels[tail];
  return outcome.lead ? 'Hết ở ô ' + pad(hour + outcome.lead) + 'h' : reasons[outcome.status];
}

export function AllocationChecks({ data, select }: {
  data: AllocationResult; select: (sku: number, h: number) => void;
}) {
  const [filter, change] = useState<Filter>('FALSE');
  const [who, show] = useState<Side>('all');
  const [page, turn] = useState(0);
  const [tail, setTail] = useState<Tail | null>(null);
  const { scope: s, review } = data;
  if (!review || !s.review) return null;
  const { checks, totals } = review;
  const [a, b] = totals;
  const sides = { all: 'Tất cả các lượt', onlyA: 'Chỉ ' + a.policy, onlyB: 'Chỉ ' + b.policy, both: 'Cả hai cùng cấp' };
  const candidates = checks.filter(item => who === 'all' || side(item) === who);
  const rows = (k: Filter) => candidates.filter(item => k === 'all' || item.outcome.status === k);
  const shown = rows(filter).filter(x => !tail || x.followUp === tail);
  const shared = checks.filter(item => item.outcome.status === 'FALSE' && side(item) === 'both').length;
  return <section className="ri-sheet al-checks" aria-label="Hậu kiểm lượt đã cấp">
    <header className="ri-row">
      <div><h2>Lượt kiểm tra trong ngày</h2>
        <p className="ri-caption">Cửa hàng {s.store} · {dateLabel(s.date)} · {s.products} SKU</p>
      </div>
      <label>Lọc theo bên cấp
        <select value={who} onChange={e => { show(e.target.value as Side); setTail(null); turn(0); }}>
          {Object.entries(sides).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select>
      </label>
    </header>
    <p className="al-compare-false">
      <b>{a.policy} có {a.counts.FALSE} báo sai</b> và <b>{b.policy} có {b.counts.FALSE}</b>.
      Hai bên cùng báo sai {shared} lần tại cùng SKU và ô giờ.
    </p>
    <div className="al-counts" role="group" aria-label="Kết quả nếu đã cấp ở cùng ô">
      {filters.map(k => <button key={k} type="button" aria-pressed={filter === k}
        onClick={() => { change(k); setTail(null); turn(0); }}>{k === 'all' ? 'Tất cả' : reasons[k]} <b>{rows(k).length}</b></button>)}
    </div>
    {filter === 'FALSE' && rows('FALSE').length > 0 && <details className="al-alert-follow" open={tail !== null || undefined}>
      <summary>Điều gì xảy ra sau ba ô dự báo?{tail && ' · '+tailLabels[tail]+' ('+shown.length+')'}</summary>
      <p>Tất cả các lượt dưới đây vẫn tính là báo sai. Lượt ở ô 18h chỉ có ba ô theo dõi trong ngày.</p>
      <div className="al-counts" role="group" aria-label="Nhãn sau kỳ dự báo">{tailKeys.map(key => {
        const n = rows('FALSE').filter(x => x.followUp === key).length;
        if (key === 'UNKNOWN' && !n) return null;
        return <button key={key} type="button" aria-pressed={tail === key} disabled={!n}
          onClick={() => { setTail(tail === key ? null : key); turn(0); }}>{tailLabels[key]} <b>{n}</b></button>;
      })}</div>
      {tail && <button type="button" className="ri-link" onClick={() => { setTail(null); turn(0); }}>Xem mọi báo sai</button>}
    </details>}
    <p className="ri-caption">Mỗi dòng là một SKU ở một ô được ít nhất một bên chọn. Nếu nhãn hết hàng đầu tiên ở ngoài kỳ ba ô, lượt đó tính là báo sai.
      Chọn dòng để xem căn cứ tại ô cấp lượt.</p>
    {shown.length ? <>
      <div className="al-check-grid al-check-head" aria-hidden="true">
        <span>Ô giờ · SKU</span><span>{a.policy}</span><span>{b.policy}</span><span>Đối chiếu nhãn</span>
      </div>
      {shown.slice(page*size,(page+1)*size).map(item =>
        <button type="button" className="al-check-grid al-check-row" key={item.hour + '-' + item.product}
          aria-label={'Xem lượt SKU '+item.product+' ở ô '+pad(item.hour)+'h · Biết tại '+pad(item.hour+1)+'h · '+reasons[item.outcome.status]}
          aria-pressed={s.hour === item.hour && s.product === item.product} onClick={() => select(item.product, item.hour)}>
          <span><b>{pad(item.hour)}h · SKU {item.product}</b><small>Điểm {allocationRates(item, s.threshold).score}</small></span>
          {item.decisions.map((d,i) => <span key={i} data-granted={d.reason === 'ISSUED'}>
            <em>{totals[i].policy} · </em>{d.reason === 'ISSUED' ? 'Lượt '+d.after : reasons[d.reason]}
          </span>)}
          <span data-status={item.outcome.status}><b>{reasons[item.outcome.status]}</b><small>{followUp(item)}</small></span>
        </button>)}
      <div className="ri-row al-pages">
        <span>{page*size+1}–{Math.min((page+1)*size, shown.length)} / {shown.length} mốc</span>
        <div className="ri-pager">
          <Button aria-label="Trang lượt trước" disabled={!page} onClick={() => turn(page-1)}><ChevronLeft size={16}/></Button>
          <Button aria-label="Trang lượt sau" disabled={(page+1)*size >= shown.length} onClick={() => turn(page+1)}><ChevronRight size={16}/></Button>
        </div>
      </div>
    </> : <p role="status" className="al-empty">{checks.length ? 'Không có lượt phù hợp với bộ lọc.' :
      'Hai bên đều không cấp lượt trong ngày này.'}
      {checks.length > 0 && <Button variant="ghost" onClick={() => { change('all'); show('all'); setTail(null); turn(0); }}>Xem tất cả</Button>}
    </p>}
  </section>;
}
