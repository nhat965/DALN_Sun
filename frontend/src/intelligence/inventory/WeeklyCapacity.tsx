import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { CalendarClock, Play, RotateCcw } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../ui/primitives';
import { asDate, fmt, type Detail, type Navigate, type Selection } from './contract';
import { allocate, methods, reviewCapacity, type Allocation, type CapacityFilter, type CapacityPlan,
  type CapacityRun, type CapacitySettings } from './capacityContract';

type Props = { data: Detail; selection: Selection; navigate: Navigate };
const labels = {
  NONE: 'Không nhập', MEAN_13: 'Bình quân 13 tuần', POISSON: 'Trung bình dự báo', Q50: 'Trung vị',
  Q90: 'Phân vị 90%', MARGINAL_Q90: 'Chia lô theo 90%', MARGINAL_13: 'Chia lô theo lịch sử',
};
const groups = { REQUESTED: 'Có đề xuất', ALLOCATED: 'Được cấp', PARTIAL: 'Chỉ nhận một phần', DEFERRED: 'Bị hoãn' };
const reasons = {
  NO_REQUEST: 'Không cần bổ sung theo cách tính này',
  NO_SUPPORT: 'Không tuần nào trong 13 tuần qua bán vượt tồn đầu giả định',
  FULL: 'Nhận đủ lượng đề xuất',
  OUTSIDE_SHORTLIST: 'Ngoài nhóm mã được xét cấp',
  NO_FURTHER_GAIN: 'Lô tiếp theo không giúp đáp ứng thêm số bán ở 13 tuần trước',
  UNIT_LIMIT: 'Không còn đủ lượng cho một lô nữa',
};
const initial: CapacityFilter = { method: 'MARGINAL_Q90', group: 'REQUESTED', page: 1 };
const defaults = { units: '3000', slots: '125', pack: '1', usablePercent: '100' };
const settingsLabels = { units: 'Tối đa bao nhiêu đơn vị?', slots: 'Tối đa bao nhiêu mã?', pack: 'Đơn vị mỗi lô' };
const fields = ['units','slots','pack'] as const;
const limits = { units: 30000, slots: 3000, pack: 1000 };
const relative = (d: number) => d === 0 ? 'bằng nhau' : (d > 0 ? 'tăng ' : 'giảm ') + fmt(Math.abs(d),1);

function Reason({ item, marginal }: { item: Allocation; marginal: boolean }) {
  return <p>{reasons[item.reason]}. {item.rank !== null && <>Hạng {fmt(item.rank)} theo {marginal
    ? <>lượng bán có thể đáp ứng thêm trong 13 tuần trước, bình quân <b>{fmt(item.score/130)}</b> đơn vị mỗi tuần.</>
    : <>lượng thiếu dự kiến <b>{fmt(item.score/10)}</b> đơn vị.</>}</>}</p>;
}

function Review({ run, navigate }: { run: CapacityRun; navigate: Navigate }) {
  const q = useQuery({ queryKey: ['inventory-v1', 'capacity-review', run.run.outputChecksum],
    queryFn: ({ signal }) => reviewCapacity(run,signal), retry: false, gcTime: 0 });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()}/>;
  if (!q.data) return <Loading label="Đang đối chiếu lượng bán tuần sau…"/>;
  const { result, outcome, missing } = q.data;
  const { sku, methods: plans, list } = run.run;
  if (!result) return <p role="status">Thiếu số bán của {fmt(missing)} mã. Chưa thể đối chiếu cả cửa hàng.</p>;
  const selected = result.methods.find(r => r.id === list.method)!;
  const [, , point, , high, adaptive] = result.methods;
  const maximum = Math.max(1,...result.methods.map(r => r.short));
  return <div className="iv-sim-review iv-capacity-results">
    <p role="status" className="iv-warning"><b>Hậu kiểm · Tuần chốt {asDate(outcome.date)}</b><br/>
      Sổ ghi bán {fmt(result.sales)} đơn vị trong nhóm được so sánh, riêng {sku} bán {fmt(outcome.sales)}.
      Lượng thiếu dưới đây là phần số bán không được đáp ứng trong mô phỏng giao trước bán.</p>
    <div className="iv-scroll iv-weekly-table" tabIndex={0} role="region" aria-label="Hậu kiểm phân bổ của cửa hàng">
      <p className="iv-weekly-hint">Cuộn ngang để xem mức thiếu của mã đang chọn và tồn cuối.</p>
      <table>
        <thead><tr><th>Cách cấp</th><th>Đã cấp</th><th>Thiếu</th><th>Mã thiếu</th><th>{sku} thiếu</th><th>Còn lại</th></tr></thead>
        <tbody>{result.methods.map((r,i) => <tr key={r.id} aria-current={list.method === r.id} data-rule={r.id}>
          <th scope="row">{labels[r.id]}</th><td>{fmt(plans[i].allocated)}</td>
          <td>{fmt(r.short)}<progress aria-hidden="true" value={r.short} max={maximum}/></td>
          <td>{fmt(r.shortSkus)}</td><td>{fmt(r.selection.short)}</td><td>{fmt(r.ending)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p>Thanh biểu thị lượng thiếu từ 0 đến {fmt(maximum)} đơn vị. Một mã thiếu khi còn số bán chưa đáp ứng.</p>
    <div className="iv-weekly-difference">
      <b>Phân vị 90% so với trung bình dự báo</b>
      <p>Lượng thiếu {relative(high.short-point.short)}. Lượng cấp {relative(plans[4].allocated-plans[2].allocated)}.</p>
      <b>Giữ đề xuất 90% và chia từng lô</b>
      <p>Lượng thiếu cả nhóm {relative(adaptive.short-high.short)}, riêng {sku} {relative(adaptive.selection.short-high.selection.short)}.
        Số mã được cấp {relative(plans[5].receivedSkus-plans[4].receivedSkus)}.</p>
    </div>
    <h3>{labels[selected.id]} · Vì sao còn thiếu {fmt(selected.short)} đơn vị?</h3>
    <div className="iv-plan-counts">
      <div><span>Do hai giới hạn</span><b>{fmt(selected.capacityLoss)}</b><small>Vẫn thiếu nếu biết trước số bán.</small></div>
      <div><span>Do mức đề xuất</span><b>{fmt(selected.requestLoss)}</b><small>Thiếu thêm khi giữ trần của từng mã.</small></div>
      <div><span>Do cách cấp</span><b>{fmt(selected.allocationLoss)}</b><small>Chênh lệch so với cách cấp tốt nhất khi đã biết số bán.</small></div>
    </div>
    <p>Đây là phép tách sau khi biết kết quả. Không dùng số bán tuần sau để xếp hạng. Nếu bỏ cả hai giới hạn
      và cấp đủ từng đề xuất, lượng thiếu mô phỏng là {fmt(selected.uncappedShort)} đơn vị.</p>
    <button className="iv-link" onClick={() => navigate({ tab:'replay', date:outcome.date, review:undefined,
      capacity:undefined }, true)}>Mở sổ {sku} ngày {asDate(outcome.date)} với hậu kiểm tắt</button>
    <details><summary>Nguồn và kết quả đối chiếu</summary><p>{outcome.record} · Số dư {fmt(outcome.book)}</p>
      <p>Mã trạng thái <code>{outcome.snapshot}</code></p><p>Kết quả <code>{q.data.outputChecksum}</code></p></details>
  </div>;
}

function Compare({ plan }: { plan: CapacityPlan }) {
  const { settings: s, sku, methods: table, list } = plan;
  const active = table.find(r => r.id === list.method)!;
  return <>
    <div className="iv-bar"><h2>Phân bổ cho SHOP · {asDate(plan.start)}</h2><Status tone="warning">Mô phỏng</Status></div>
    <p role="status">Có {fmt(plan.eligible)} trong {fmt(plan.catalog)} mã đủ dữ liệu. Giữ cả mã chưa được cấp trong so sánh.
      Có {fmt(plan.excluded.missing ?? 0)} mã thiếu số dư, {fmt(plan.excluded.negative ?? 0)} mã có số dư âm.</p>
    <div className="iv-scroll iv-weekly-table" tabIndex={0} role="region" aria-label="Phân bổ theo giới hạn của cửa hàng">
      <p className="iv-weekly-hint">Cuộn ngang để xem số lô và lượng cấp cho mã đang chọn.</p>
      <table>
        <thead><tr><th>Cách cấp</th><th>Đã cấp</th><th>Mã nhận</th><th>Hoãn</th><th>Số lô</th><th>{sku} nhận</th></tr></thead>
        <tbody>{table.map(r => <tr key={r.id} aria-current={r.id === active.id} data-rule={r.id}>
          <th scope="row">{labels[r.id]}</th><td>{fmt(r.allocated)}<progress aria-hidden="true" value={r.allocated} max={s.units || 1}/></td>
          <td>{fmt(r.receivedSkus)}</td><td>{fmt(r.deferred)}</td><td>{fmt(r.lots)}</td><td>{fmt(r.selection.allocated)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p>Thanh biểu thị lượng đã cấp trên {fmt(s.units)} đơn vị. Mỗi mã nhận một hay nhiều lô vẫn chỉ chiếm một chỗ.
      Cột hoãn đếm mã có đề xuất nhưng không nhận được lô nào.</p>
    <details><summary>Cách xếp hạng và giới hạn bằng chứng</summary>
      <p>Bốn cách đầu có nhập hàng xếp từ mức thiếu dự kiến cao nhất. Mỗi mã được cấp đủ đề xuất trước khi
        xét mã sau nếu còn đủ lượng. Dùng bình quân 13 tuần hoặc dự báo LightGBM theo trung bình Poisson, trung vị và phân vị 90%.</p>
      <p>Hai cách chia lô giữ đề xuất theo phân vị 90% hoặc dựa vào tuần bán nhiều nhất trong 13 tuần.
        Xét tối đa {fmt(s.slots)} mã theo lượng bán có thể đáp ứng thêm nếu cấp đủ, tính trên cùng 13 tuần.
        Ưu tiên lô tiếp theo có thể đáp ứng thêm nhiều nhất. Dừng nếu không còn tuần nào được lợi.
        Mã bằng điểm được xếp theo thứ tự mã, các lô bằng điểm theo thứ tự đã xếp.</p>
      <p>Từ {asDate(plan.first)} đến {asDate(plan.start)}, {sku} bán {fmt(plan.trailing)} đơn vị.
        Lịch của nguồn đã dịch. Không xác nhận tồn vật lý, lượng bán bị mất hay kết quả đặt hàng thật.</p>
      <p>{plan.record} · {plan.replayReference}</p><p>Mốc mô hình {asDate(plan.cutoff)} · <code>{plan.model}</code></p>
      <p>Đầu vào <code>{plan.planInput}</code></p><p>Kế hoạch <code>{plan.planChecksum}</code></p>
      <p>Trang kết quả <code>{plan.outputChecksum}</code></p>
    </details>
  </>;
}

type Focus = 'method' | 'group' | 'page';
function Results({ attempt, filter, navigate, focus }: {
  attempt: CapacityRun; filter: (f: CapacityFilter, target: Focus) => void; navigate: Navigate; focus?: Focus;
}) {
  const [review, setReview] = useState(false);
  const section = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!focus) return;
    const el = section.current?.querySelector<HTMLElement>('[data-resume="'+focus+'"]');
    el?.focus({ preventScroll:true });
    el?.scrollIntoView({ block:'center' });
  }, [focus]);
  const { run: plan } = attempt;
  const { list, sku, settings } = plan;
  const { method, group, page } = list;
  const active = plan.methods.find(r => r.id === method)!;
  const a = active.selection;
  const pages = Math.ceil(list.total/list.size);
  const marginal = method.startsWith('MARGINAL');
  return <>
    <section ref={section} className="iv-panel iv-weekly-output iv-capacity">
      <Compare plan={plan}/>
      <div className="iv-fields">
        <label>Cách cấp cần xem
          <select data-resume="method" value={method} onChange={e => filter({ method:e.target.value as CapacityFilter['method'], group, page:1 },'method')}>
            {methods.slice(1).map(k => <option key={k} value={k}>{labels[k]}</option>)}
          </select>
        </label>
        <label>Nhóm mã cần xem
          <select data-resume="group" value={group} onChange={e => filter({ method, group:e.target.value as CapacityFilter['group'], page:1 },'group')}>
            {Object.entries(groups).map(([k,title]) => <option key={k} value={k}>{title}</option>)}
          </select>
        </label>
      </div>
      <div className="iv-plan-counts">
        <div><span>Đề xuất cho {fmt(active.candidates)} mã</span><b>{fmt(active.requested)} đơn vị</b></div>
        <div><span>Chưa dùng trong hạn mức</span><b>{fmt(active.spareUnits)} đơn vị</b><small>Trần {fmt(settings.units)} đơn vị</small></div>
        <div><span>Còn chỗ nhận</span><b>{fmt(active.spareSlots)} mã</b><small>{fmt(active.partial)} mã chỉ nhận một phần</small></div>
      </div>
      <div className="iv-weekly-difference"><b>{sku} · Nhận {fmt(a.allocated)} trên {fmt(a.requested)} đơn vị đề xuất</b>
        <p>Tồn đầu giả định {fmt(a.opening)}. {plan.sameBookWithSales && 'Số dư không đổi suốt bốn lần chốt dù có bán.'}</p>
        <Reason item={a} marginal={marginal}/>
      </div>
      <h3>{groups[group]} · {fmt(list.total)} mã</h3>
      {list.total ? <>
        <p className="iv-note">Đề xuất và lượng nhận tính theo đơn vị. Cuộn ngang để xem lý do của từng mã.</p>
        <div className="iv-scroll iv-capacity-list" data-resume="page" tabIndex={0} role="region" aria-label={`Các mã trong phương án · Trang ${page}/${pages}`}>
          <table><thead><tr><th>Mã hàng</th><th>Hạng</th><th>Đề xuất</th><th>Nhận</th><th>Vì sao?</th></tr></thead>
            <tbody>{list.items.map(r => <tr key={r.sku} aria-current={r.sku === sku}>
              <th scope="row"><button className="iv-link" onClick={() => navigate({ tab:'replay',sku:r.sku,channel:'-',
                review:undefined,capacity:undefined },true)}>{r.sku}</button></th>
              <td>{fmt(r.rank)}</td><td>{fmt(r.requested)}</td><td>{fmt(r.allocated)}</td>
              <td><details><summary>Chi tiết</summary><Reason item={r} marginal={marginal}/></details></td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="iv-actions iv-capacity-pages">
          <Button disabled={page<=1} onClick={() => filter({ method,group,page:page-1 },'page')}>Trang trước</Button>
          <span>Trang {page}/{pages}</span>
          <Button disabled={page>=pages} onClick={() => filter({ method,group,page:page+1 },'page')}>Trang sau</Button>
        </div>
        <p>Chọn mã để phát lại từ sổ tuần. Đổi nhóm hoặc trang giữ nguyên phân bổ và tắt hậu kiểm.</p>
      </> : <p role="status">Không có mã trong nhóm này. Chọn nhóm khác để xem.</p>}
    </section>
    <details key={plan.outputChecksum} className="iv-panel iv-follow iv-capacity-review"
      onToggle={e => setReview(e.currentTarget.open)}>
      <summary><CalendarClock size={16}/> Hậu kiểm cả cửa hàng theo số bán tuần sau</summary>
      {review && <Review run={attempt} navigate={navigate}/>}
    </details>
  </>;
}

export default function WeeklyCapacity({ data, selection, navigate }: Props) {
  const [assumed, setAssumed] = useState(false);
  const [values, setValues] = useState(defaults);
  const [settings, setSettings] = useState<CapacitySettings>();
  const [filter, setFilter] = useState<CapacityFilter>(initial);
  const [focus, setFocus] = useState<Focus>();
  const { state: s, predictions } = data;
  const record = predictions.current.find(r => r.horizon === 1);
  const possible = record && predictions.status === 'AVAILABLE' && s.onHand !== null && s.onHand >= 0 &&
    s.onHand <= 100000 && s.sourceQuality === 'LEDGER_ONLY' && s.ageDays === 0;
  const q = useQuery({ queryKey: ['inventory-v1','weekly-capacity',s.checksum,selection.index,predictions.checksum,settings,filter],
    queryFn: ({ signal }) => allocate(selection,data,settings!,filter,signal),
    enabled: !!(settings && assumed && possible), retry:false, gcTime:0, refetchOnWindowFocus:false });
  function change(next: typeof defaults) {
    setSettings(undefined);
    if (values.usablePercent !== next.usablePercent) setAssumed(false);
    setValues(next);
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!assumed || !possible) return;
    setFocus(undefined);
    setFilter(initial);
    setSettings({ units:Number(values.units), slots:Number(values.slots), pack:Number(values.pack),
      usablePercent:Number(values.usablePercent) as CapacitySettings['usablePercent'] });
  }
  return <>
    <section className="iv-panel iv-capacity-form iv-weekly-form">
      <div className="iv-bar"><h2>Chia hàng khi có giới hạn</h2><Status tone="warning">Chỉ mô phỏng</Status></div>
      <p>{s.storeId} · {asDate(s.businessDate)} · Số dư sổ của {s.productId} là {fmt(s.onHand)}.
        Thử nhiều cách phân bổ trên cùng danh mục. Hàng đến một lần trước khi bán tuần tới.</p>
      {!possible ? <p role="status">Cần số dư không âm và dự báo đúng tuần. Có 39 tuần đã nghiên cứu.
        {' '}<button className="iv-link" onClick={() => navigate({ sku:'A118582',channel:'-',date:'2022-03-06' },true)}>
          Mở tuần 06/03/2022</button></p> :
        <form className="iv-plan" onSubmit={submit}>
          <div className="iv-fields">
            {fields.map(k => <label key={k}>{settingsLabels[k]}
              <input type="number" value={values[k]} min={k==='pack'?1:0} max={limits[k]} required
                onChange={e => change({ ...values,[k]:e.target.value })}/>
            </label>)}
            <label>Phần số dư dùng được
              <select value={values.usablePercent} onChange={e => change({ ...values,usablePercent:e.target.value })}>
                {[100,50,0].map(n => <option key={n} value={n}>{n}%</option>)}
              </select>
            </label>
          </div>
          {Number(values.pack)>Number(values.units) && <p>Không đủ lượng cho một lô. Mọi cách cấp đều nhận 0.</p>}
          <label className="iv-check"><input type="checkbox" checked={assumed} required onChange={e => {
            setSettings(undefined); setAssumed(e.target.checked);
          }}/><span>Thử dùng {values.usablePercent}% số dư sổ của từng mã, giả định bán một đơn vị trừ một đơn vị tồn.
            Sổ có thể giữ số cũ. Không tạo đơn hàng thật.</span></label>
          <div className="iv-actions">
            <Button type="submit" variant="primary" disabled={!assumed || !!settings}>
              <Play size={16}/> So sánh cách cấp hàng</Button>
            <Button type="button" onClick={() => { change(defaults); setAssumed(false); setFilter(initial); }}>
              <RotateCcw size={16}/> Khôi phục</Button>
          </div>
        </form>}
    </section>
    {possible && assumed && settings && (q.isError ? <div className="iv-panel">
      <ErrorState error={q.error} onRetry={() => void q.refetch()}/>
      <p>Nếu chưa có chỉ mục phân bổ, chạy <code>npm run retail:inventory:capacity:build</code> sau khi có dự báo.</p>
    </div> : !q.data ? <Loading label="Đang kiểm tra và phân bổ cho cả cửa hàng…"/> :
      <Results key={q.data.run.outputChecksum} attempt={q.data} focus={focus}
        filter={(value,target) => { setFocus(target); setFilter(value); }} navigate={navigate}/>)}
  </>;
}
