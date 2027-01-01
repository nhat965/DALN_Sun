import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Clock3, Pause, Play } from 'lucide-react';
import { Button, Empty, ErrorState, Loading, Status } from '../../ui/primitives';
import { Filter } from './Catalog';
import { asDate, fmt, offset, type Navigate, type Query } from './contract';
import { arms, assessment, catalog, frame, reasons, usePolicy, type Frame, type ReviewedCalls } from './policy';

const periods = { validation: 'Kiểm định · 10–11/2024', retrospective: 'Hồi cứu · 12/2024–02/2025', replication: 'Đối chiếu v3 · 04–06/2025' };
const rules = {
  P0: 'Dùng lượt khi đủ ngưỡng', P1: 'Chia đều trong ngày', P2: 'Chia theo rủi ro tuần trước',
  P3: 'Giữ lượt cho điểm cao hơn', P4: 'Mở lượt theo tải cửa hàng', P5: 'Bảo vệ buổi sáng',
};
const hLabel = (h: number) => String(h).padStart(2, '0') + 'h';
const percent = (n: number | null) => n === null ? '—' : fmt(n * 100, 1) + '%';
const demo = { window: 'validation', week: '2024-10-14', ltStore: '16', ltDate: '2024-10-17', hour: '11', k: '10', ltSku: '156' };
const lastSlot = { ...demo, ltStore: '358', ltDate: '2024-10-19', ltSku: '376' };

function DecisionTable({ data, navigate, sku }: { data: Frame; navigate: Navigate; sku?: string }) {
  const selected = sku !== undefined ? data.items.find(r => String(r.sku) === sku) :
    data.items.find(r => r.arms.P0.reason !== r.arms.P3.reason && r.arms.P5.reason === 'ISSUED') ?? data.items[0];
  const after = data.mode === 'POST_REVIEW';
  const pages = Math.ceil(data.total / 20);
  if (!selected && (sku !== undefined || data.page > 1)) return <div className="iv-panel">
    <p>Mã hoặc trang không thuộc danh sách ở giờ đã chọn.</p>
    <Button onClick={() => navigate({ ltSku: undefined, ltPage: undefined, review: undefined })}>Về trang SKU đầu tiên</Button>
  </div>;
  if (!selected) return <Empty title="Không có SKU đủ lịch sử ở mốc này" description="Hãy chọn ngày, cửa hàng hoặc trang khác."/>;
  return <div className="iv-duo">
    <section className="iv-panel">
      <div className="iv-bar"><h2>Quyết định lúc {hLabel(data.hour)}</h2><p>Chọn một mã để xem lý do</p></div>
      <div className="iv-scroll" tabIndex={0} role="region" aria-label="Lượt theo mã hàng">
        <table>
          <thead><tr><th>SKU</th><th>Rủi ro</th><th>P0</th><th>P3</th><th>P5</th>{after && <th>Hậu kiểm</th>}</tr></thead>
          <tbody>{data.items.map(r => <tr key={r.sku} data-focus={r.sku === selected.sku}>
            <td><button aria-pressed={r.sku === selected.sku} className="iv-link" onClick={() => navigate({ ltSku: String(r.sku) })}>{r.sku}</button></td>
            <td>{percent(r.score)}</td>
            {(['P0', 'P3', 'P5'] as const).map(a => <td key={a}>{reasons[r.arms[a].reason]}</td>)}
            {after && <td>{!r.postReview ? '—' : r.postReview.lead ? 'Thiếu sau ' + r.postReview.lead + ' ô' : 'Chưa thiếu trong 3 ô'}</td>}
          </tr>)}</tbody>
        </table>
      </div>
      {pages > 1 && <div className="iv-pagination">
        <Button aria-label="Trang SKU trước" disabled={data.page <= 1} onClick={() => navigate({ ltPage: String(data.page-1), ltSku: undefined })}><ChevronLeft size={16}/></Button>
        <span>{data.page} / {pages}</span>
        <Button aria-label="Trang SKU tiếp" disabled={data.page >= pages} onClick={() => navigate({ ltPage: String(data.page+1), ltSku: undefined })}><ChevronRight size={16}/></Button>
      </div>}
    </section>
    <section className="iv-panel">
      <h2 tabIndex={-1} id="iv-lt-decision">Vì sao SKU {selected.sku}?</h2>
      <p>Điểm {percent(selected.score)} · Ngưỡng chung {percent(data.threshold)}</p>
      {arms.map(a => {
        const row = selected.arms[a];
        return <div key={a} className="iv-pair">
          <span>{a} · Còn {data.budget-row.before}/{data.budget} lượt</span><b>{reasons[row.reason]}</b>
          {row.reason === 'DEFERRED' && <small>{row.cap <= row.before ? 'Đã cấp hết ' + row.cap + ' lượt được mở.' :
            'Mức tối thiểu để cấp lúc này là ' + percent(row.floor) + '.'}</small>}
        </div>;
      })}
      <p className="iv-note">P5D {data.fallback ? 'dùng P0 khi thiếu lịch sử.' :
        'bảo vệ ' + data.protectedSlots + ' lượt đầu buổi sáng. Tuần trước có ' + data.priorSkuDays +
        ' ngày-SKU vượt ngưỡng. Hệ số báo sớm giờ này là ' + fmt(data.earlyWeight) + '.'}</p>
      <p>Hạn chế cảnh báo trùng trong 3 ô giờ, kết thúc chờ khi quan sát thấy thiếu. Tính lại khi sang ngày.</p>
    </section>
  </div>;
}

function ReviewedAlerts({ rows, reopen }: { rows: ReviewedCalls; reopen: Navigate }) {
  const [reference, compare] = useState<'P0' | 'P3'>('P0');
  const [filter, choose] = useState('changes');
  const matched = rows.filter(({ calls }) => calls[reference] || calls.P5).map(row => {
    const ref = row.calls[reference], candidate = row.calls.P5;
    const difference = Number((candidate?.lead ?? 0) >= 2) - Number((ref?.lead ?? 0) >= 2);
    return { ...row, difference };
  });
  const visible = matched.filter(row => filter === 'all' || (filter === 'changes' && row.difference !== 0) ||
    (filter === 'false' && row.onset === null));
  const summary = matched.reduce((v, row) => {
    if (row.difference > 0) v.gained++;
    if (row.difference < 0) v.lost++;
    return v;
  }, { lost: 0, gained: 0 });
  return <details className="iv-calls">
    <summary>Đối chiếu từng lượt · P5 so với {reference} mất {summary.lost} và thêm {summary.gained} lần báo sớm</summary>
    <div className="iv-bar">
      <Filter label="So P5 với" value={reference} values={{ P0: 'P0', P3: 'P3' }} onChange={v => compare(v === 'P3' ? 'P3' : 'P0')}/>
      <Filter label="Hiển thị lượt" value={filter} onChange={choose}
        values={{ changes: 'Khác nhau về báo sớm', false: 'Cảnh báo sai', all: 'Tất cả lượt đã cấp' }}/>
    </div>
    <p>Mỗi dòng ghép theo mã và lúc bắt đầu thiếu hàng. Cảnh báo sai chỉ ghép nếu cùng mã và giờ cấp.
      Chọn một lượt để tắt hậu kiểm và xem quyết định lúc đó.</p>
    {!visible.length ? <p>Không có lượt phù hợp.</p> : <div className="iv-scroll" role="region" aria-label="Lượt đã cấp theo đợt" tabIndex={0}>
      <table><thead><tr><th>SKU</th><th>Thiếu từ</th><th>{reference}</th><th>P5</th><th>So với {reference}</th></tr></thead>
        <tbody>{visible.map(({ sku, onset, calls, difference }) => <tr key={[sku, onset, calls.P5?.hour, calls[reference]?.hour].join('/')}>
          <th>{sku}</th><td>{onset === null ? 'Không trong 3 ô' : hLabel(onset)}</td>
          {([reference, 'P5'] as const).map(arm => {
            const c = calls[arm];
            return <td key={arm}>{!c ? 'Không cấp' : <button className="iv-link"
              aria-label={'Xem ' + arm + ' · SKU ' + sku + ' · ' + hLabel(c.hour) + ' · lượt ' + c.slot}
              onClick={() => reopen({ hour: String(c.hour), ltSku: String(sku), ltPage: String(c.page) })}>
              {hLabel(c.hour)} · lượt {c.slot} · {c.lead >= 2 ? 'Sớm' : c.lead ? 'Sát' : 'Sai'}</button>}</td>;
          })}
          <td>{difference > 0 ? 'Thêm báo sớm' : difference < 0 ? 'Mất báo sớm' : 'Không đổi số báo sớm'}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </details>;
}

function Review({ params, date, reopen }: { params: Query; date: string; reopen: Navigate }) {
  const [scope, setScope] = useState('day');
  const q = usePolicy('policy-comparison', { ...params, date, review: '1' }, assessment);
  const data = q.data?.data;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()}/>;
  if (!data) return <Loading label="Đang đối chiếu các đợt thiếu hàng…"/>;
  const selected = data.days.find(d => d.date === date);
  const results = scope === 'network' ? data.weekTotals : scope === 'week' ? data.storeTotals : selected?.active ? selected.results : null;
  return <section className="iv-panel iv-warning">
    <div className="iv-bar"><div><h2>Hậu kiểm · Có kết quả sau mốc phát lại</h2>
      <p>{scope === 'day' ? asDate(date) : asDate(data.week) + ' – ' + asDate(offset(data.week, 6))} ·
        {scope === 'network' ? ' ' + fmt(data.storeDays) + ' ngày-cửa hàng' : ' Cửa hàng ' + data.store +
          (scope === 'week' ? ' · ' + data.activeDays + ' ngày đủ dữ liệu' : '')}</p></div>
      <Filter label="Phạm vi so sánh" value={scope} onChange={setScope}
        values={{ day: 'Ngày đã chọn', week: 'Tuần tại cửa hàng', network: 'Tuần toàn bộ cửa hàng' }}/>
    </div>
    {!results ? <p>Ngày này không có chuỗi đủ điều kiện.</p> : <>
      <div className="iv-scroll" role="region" aria-label="Bảng hậu kiểm" tabIndex={0}><table>
        <thead><tr><th>Chính sách</th><th>Cấp</th><th>Sớm</th><th>Sát</th><th>Sai</th><th>Mất sớm buổi sáng</th>
          <th>Độ chính xác</th><th>Độ bao phủ đợt</th></tr></thead>
        <tbody>{arms.map(a => {
          const r = results[a];
          const tp = r.early + r.near;
          return <tr key={a} data-focus={a === 'P5'}><th>{a}</th>
            {[r.issued, r.early, r.near, r.false, r.morningLost].map((n, i) => <td key={i}>{fmt(n)}</td>)}
            <td>{percent(r.issued ? tp/r.issued : null)}</td><td>{percent(r.episodes ? tp/r.episodes : null)}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <p>Trong {fmt(results.P0.episodes)} đợt đủ điều kiện, {fmt(results.P0.modelBelow)} đợt không có điểm đạt ngưỡng.
        P5 bỏ lỡ {fmt(results.P5.exhausted)} đợt vì hết lượt và {fmt(results.P5.deferred)} đợt sau khi giữ lượt.</p>
      <p>Báo sớm trước 2–3 ô giờ, báo sát trước 1 ô. Một đợt chỉ được tính một lần. Mất sớm buổi sáng là đợt P0
        đã báo sớm từ 06–11h mà chính sách so sánh không báo sớm được trong cả ngày.</p>
      {scope === 'day' && <ReviewedAlerts rows={data.audit.rows} reopen={reopen}/>}
    </>}
  </section>;
}

function Hourly({ base, params, navigate }: { base: Query; params: Query; navigate: Navigate }) {
  const [playing, play] = useState(false);
  const [speed, setSpeed] = useState('1');
  const hour = Number(params.hour ?? '11');
  const date = params.ltDate ?? base.week!;
  const review = params.review === '1';
  const q = usePolicy('allocation', { ...base, week: undefined, date, hour: String(hour), page: params.ltPage,
    review: review ? '1' : '0' }, frame);
  const data = q.data?.data;
  const seek = (h: number) => navigate({ hour: String(h), ltPage: undefined, ltSku: undefined, review: undefined });
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current && data && !review) {
      opened.current = false;
      const heading = document.getElementById('iv-lt-decision');
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: 'center' });
    }
  }, [data, review]);
  useEffect(() => {
    if (!playing || !data || review) return;
    if (hour === 18) { play(false); return; }
    const id = window.setTimeout(() => seek(hour+1), 1500/Number(speed));
    return () => window.clearTimeout(id);
  }, [playing, hour, data, speed, review]);
  return <>
    <section className="iv-panel">
      <div className="iv-bar">
        <h2><Clock3 size={18}/> {asDate(date)} · {hLabel(hour)}</h2>
        <label className="iv-check"><input type="checkbox" checked={review} onChange={e => {
          play(false); navigate({ review: e.target.checked ? '1' : undefined });
        }}/> Hậu kiểm cả ngày và tuần</label>
      </div>
      <div className="iv-replay">
        <Button aria-label="Lùi một giờ" disabled={hour <= 6} onClick={() => { play(false); seek(hour-1); }}><ChevronLeft size={18}/></Button>
        <Button variant="primary" aria-label={playing ? 'Tạm dừng theo giờ' : 'Phát theo giờ'} onClick={() => {
          if (!playing) seek(hour === 18 ? 6 : hour);
          play(!playing);
        }}>{playing ? <Pause size={16}/> : <Play size={16}/>}</Button>
        <Button aria-label="Tiến một giờ" disabled={hour >= 18} onClick={() => { play(false); seek(hour+1); }}><ChevronRight size={18}/></Button>
        <input type="range" aria-label="Giờ phát lại" min="6" max="18" value={hour}
          onChange={e => { play(false); seek(Number(e.target.value)); }}/>
        <Filter label="Tốc độ" value={speed} values={{ 1: '1×', 2: '2×', 4: '4×' }} onChange={setSpeed}/>
      </div>
      <p className="iv-note">Từ 06h đến 18h · Chỉ số ô giờ của nguồn. {review ? 'Đã mở kết quả sau mốc.' : 'Các nhãn tương lai đang ẩn.'}</p>
    </section>
    {q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()}/> : !data ?
      <Loading label="Đang phát lại phân bổ…"/> : <>
        <section className="iv-panel">
          <div className="iv-bar"><h2>Phân bổ {data.budget} lượt kiểm tra</h2>
            <p>{data.curve.at(-1)?.ranked} SKU đạt ngưỡng lúc {hLabel(hour)} · {data.total} SKU có chuỗi hợp lệ</p></div>
          <div className="iv-budget">{arms.map(a => <div key={a}>
            <span><b>{a}</b> {rules[a]}</span><progress max={data.budget} value={data.spend[a]} aria-label={'Lượt đã cấp ' + a}/>
            <small>Đã cấp {data.spend[a]} · Còn {data.budget-data.spend[a]}</small>
          </div>)}</div>
          <details><summary>Xem số lượt đã dùng lũy kế theo giờ</summary>
            <div className="iv-scroll"><table><thead><tr><th>Giờ</th>{arms.map(a => <th key={a}>{a}</th>)}</tr></thead>
              <tbody>{data.curve.map(v => <tr key={v.hour}><th>{hLabel(v.hour)}</th>
                {arms.map(a => <td key={a}>{v.used[a]}</td>)}</tr>)}</tbody></table></div>
          </details>
        </section>
        {review && <Review params={base} date={date} reopen={change => {
          opened.current = true;
          play(false);
          navigate({ ...change, review: undefined }, true);
        }}/>}
        <DecisionTable data={data} navigate={navigate} sku={params.ltSku}/>
        <details className="iv-panel"><summary>Bằng chứng phân bổ</summary>
          <p>LightGBM d77 · Mô hình <code>{q.data?.model}</code></p>
          <p>Giao thức <code>{q.data?.policy}</code></p>
          <p>Chỉ mục <code>{q.data?.index}</code></p>
          <p>Ngưỡng F1 trên tuần liền trước. P5D so điểm hiện tại với cơ hội còn lại ước tính từ tuần trước.
            Không chuyển cảnh báo thành lệnh nhập hàng.</p>
        </details>
      </>}
  </>;
}

export default function PolicyAllocation({ params, navigate }: { params: Query; navigate: Navigate }) {
  const window = params.window ?? 'validation';
  const q = usePolicy('policy-catalog', { window, week: params.week, date: params.ltDate }, catalog);
  const data = q.data?.data;
  const week = data?.week;
  const store = params.ltStore ?? String(data?.stores[0] ?? '');
  const budget = params.k ?? '10';
  const date = data?.date;
  const listed = data?.stores.some(s => String(s) === store);
  const select = (v: Query) => navigate({ review: undefined, ltPage: undefined, ltSku: undefined, ...v });
  const reset = { ltStore: undefined, ltDate: undefined, hour: undefined };
  return <>
    <div className="iv-bar">
      <div><h2>Rủi ro theo giờ · FreshRetailNet-LT</h2>
        <p>Nguồn riêng của Dingdong-Inc · CC BY 4.0 · Cửa hàng và SKU chỉ có nghĩa trong LT.</p></div>
      <Status tone="neutral">P0 mặc định · P5D hồi cứu</Status>
      <div className="iv-key">
        <Button onClick={() => select(demo)}>Mở ca tranh lượt</Button>
        <Button onClick={() => select(lastSlot)}>Mở ca lượt cuối</Button>
      </div>
    </div>
    <div className="iv-lt-filters">
      <Filter label="Đợt nghiên cứu" values={periods} value={window} onChange={window => select({ ...reset, window, week: undefined })}/>
      {data && week && <>
        <Filter label="Tuần từ" values={Object.fromEntries(data.weeks.map(w => [w, asDate(w)]))} value={week}
          onChange={week => select({ ...reset, week })}/>
        <Filter label="Cửa hàng LT" values={Object.fromEntries(data.stores.map(s => [s, String(s)]))}
          value={listed ? store : ''} empty={listed ? undefined : 'Chọn cửa hàng'}
          onChange={ltStore => select({ ltStore })}/>
        <Filter label="Ngày" values={Object.fromEntries(Array.from({ length: 7 }, (_, i) =>
          [offset(week,i), asDate(offset(week,i))]))} value={date} onChange={ltDate => select({ ltDate })}/>
        <Filter label="Hạn mức mỗi ngày" values={{ 5: '5 lượt', 10: '10 lượt', 20: '20 lượt' }} value={budget}
          onChange={k => select({ k })}/>
      </>}
    </div>
    {q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()}/> :
      !data || !week || !date ? <Loading label="Đang kiểm tra nguồn theo giờ…"/> :
      !listed ? <div className="iv-panel" role="status">
        <p>{store ? 'Cửa hàng ' + store + ' chưa đủ lịch sử' : 'Chưa có cửa hàng đủ lịch sử'} vào ngày {asDate(date)}.</p>
        {data.stores.length > 0 && <Button onClick={() => select({ ltStore: String(data.stores[0]) })}>Chọn cửa hàng có dữ liệu</Button>}
      </div> :
        <Hourly key={[window, week, store, date, budget].join('/')} base={{ window, week, store, budget, index: q.data?.index }}
          params={params} navigate={navigate}/>}
  </>;
}
