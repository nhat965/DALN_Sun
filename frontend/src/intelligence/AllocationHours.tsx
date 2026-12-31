import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '../ui/primitives';
import type { AllocationResult, AllocationStudy } from './allocationApi';
import { dateLabel, pad, quantity } from './format';

const metrics = { early: 'Đúng sớm', near: 'Đúng sát giờ', false: 'Báo sai', issued: 'Lượt đã cấp' };
type Metric = keyof typeof metrics;
const keys = Object.keys(metrics) as Metric[];
const signed = (n: number) => (n > 0 ? '+' : '') + quantity(n);
const slot = (h: number) => pad(h)+'–'+pad(h+1)+'h';

type Props = { report: AllocationStudy; scope: AllocationResult['scope']; visitHour: (h: number) => void };

export function AllocationHours({ report, scope, visitHour }: Props) {
  const [compareLT, chooseLT] = useState(false);
  const [metric, choose] = useState<Metric>('early');
  const [selected, select] = useState(Math.min(18, scope.hour));
  if (!scope.review) return null;
  const lt = compareLT && report.transfer.status === 'AVAILABLE' ? report.transfer : null;
  const source = lt?.hourly ?? report.hourly;
  const days = lt?.days ?? report.summary[0].days;
  const a = source.find(x => x.policy === scope.policy);
  const b = source.find(x => x.policy === scope.compare);
  if (!a || !b) return null;
  const rows = a.slots.map((x,i) => {
    const y = b.slots[i];
    return { hour: x.hour, first: x[metric], second: y[metric], change: y[metric] - x[metric] };
  });
  const limit = Math.max(1, ...rows.map(r => Math.abs(r.change)));
  const total = rows.reduce((n,x) => n+x.change, 0);
  const before = rows.slice(0,7).reduce((n,x) => n+x.change, 0);
  const current = rows[selected - 6];
  const population = report.group === 'development' ? 'Phát triển' : 'Hồi cứu';

  return <div className="al-hours">
    <div className="ri-row">
      <div><b>{b.policy} so với {a.policy} · {quantity(days)} ngày-cửa hàng</b>
        <p>{lt ? 'LT · 14–20/07/2025' : report.group === 'development' ?
          '50K · 02–22/05/2024' : '50K · 06–19/06/2024'} · Toàn bộ SKU trong mẫu</p>
      </div>
      {report.transfer.status === 'AVAILABLE' && <label>Kỳ đối chiếu
        <select value={lt ? 'lt' : 'train'} onChange={e => chooseLT(e.target.value === 'lt')}>
          <option value="train">50K · {population}</option><option value="lt">LT · Kỳ mới</option>
        </select>
      </label>}
    </div>
    <div className="al-counts" role="group" aria-label="Chỉ số theo giờ">
      {keys.map(key => <button key={key} type="button" aria-pressed={key === metric} onClick={() => choose(key)}>
        {metrics[key]}
      </button>)}
    </div>
    <div className="al-clock-total">
      <div><span>Ô 06 đến 12</span><b>{signed(before)}</b></div>
      <div><span>Ô 13 đến 18</span><b>{signed(total-before)}</b></div>
      <div><span>Cả ngày</span><b>{signed(total)}</b></div>
    </div>
    <p>Tính theo ô phát cảnh báo. Thanh bên trái biểu thị giảm, bên phải biểu thị tăng. Chọn ô để xem hai số gốc.</p>
    <div className="al-hour-plot" data-metric={metric} role="group" aria-label={'Chênh lệch theo ô · '+metrics[metric]}>
      <div className="al-hour-head" aria-hidden="true">
        <span>Ô giờ</span><span>{a.policy}</span><span>{b.policy}</span><span>Giảm · Tăng</span><span>Chênh</span>
      </div>
      {rows.map(r => <button className="al-hour-line" type="button" key={r.hour}
        aria-pressed={selected === r.hour} onClick={() => select(r.hour)}
        aria-label={slot(r.hour)+' · '+metrics[metric]+' · '+a.policy+' '+quantity(r.first)+' · '+b.policy+' '+quantity(r.second)+' · Chênh '+signed(r.change)}>
        <span>{slot(r.hour)}</span><span>{quantity(r.first)}</span><span>{quantity(r.second)}</span>
        <span className="al-difference" aria-hidden="true"><i data-negative={r.change < 0}
          style={{ width: Math.abs(r.change)/limit*50+'%' }}/></span>
        <b>{signed(r.change)}</b>
        {r.hour === selected && <small>{a.policy} {quantity(r.first)} · {b.policy} {quantity(r.second)}</small>}
      </button>)}
    </div>
    <div className="ri-row al-clock-readout">
      <div role="status"><b>{slot(selected)} · {metrics[metric]}</b>
        <p>{a.policy} {quantity(current.first)} · {b.policy} {quantity(current.second)} · Chênh {signed(current.change)}</p>
      </div>
      {!lt && <Button onClick={() => visitHour(selected)}>Mở ô tại CH {scope.store} · {dateLabel(scope.date)} <ArrowRight size={15}/></Button>}
    </div>
    <p>Ngày dùng đủ 10 lượt đến hết ô 12–13h · {a.policy} {quantity(a.fullBy12)}/{quantity(days)}
      {' · '}{b.policy} {quantity(b.fullBy12)}/{quantity(days)}. Trong cả ngày lần lượt là {quantity(a.fullDays)} và {quantity(b.fullDays)}.</p>
    {lt && <p>LT dùng cửa hàng và danh mục riêng. Kết quả chỉ hiển thị tổng hợp.
      Không liên kết mã cửa hàng hay SKU với 50K.</p>}
  </div>;
}
