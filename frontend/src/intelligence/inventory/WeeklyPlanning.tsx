import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { ArrowLeft, ArrowRight, RotateCcw } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../ui/primitives';
import { asDate, detail, fetchInventory, fmt, offset, span, useInventory, type Detail, type Navigate, type Selection } from './contract';
import { Filter } from './Catalog';
import { InventoryPlot } from './InventoryPlot';

const day = z.iso.date();
const checksum = z.string().regex(/^[a-f0-9]{64}$/);
const n = z.number().int().nonnegative();
const position = z.object({ balance: n, transit1: n, transit2: n });
const method = z.enum(['mean13', 'critical', 'historical', 'custom', 'published']);
const labels = { mean13: 'Trung bình 13 tuần', critical: 'Theo chi phí', historical: 'Học từ lịch sử',
  custom: 'Tự chọn', published: 'Đối chứng VN2' };
const colors = { mean13: 'baseline', critical: 'inventory', historical: 'traffic', custom: 'behavior', published: 'sales' } as const;
const rate = z.number().min(0).max(1).nullable();
const calibration = z.object({
  version: z.literal('inventory.vn2.service.1'), mode: z.literal('SIMULATION_ONLY'), salesProxy: z.literal('REPORTED_SALES'),
  first: day, cutoff: day, volume: n, periods: z.literal(10), active: n, minimumUnits: n, minimumActivePercent: n,
  protocol: checksum, checksum, historySha256: checksum,
  curve: z.array(z.object({ percentile: n.max(99), fill: rate, missed: n, scoreCents: n })).length(8),
  options: z.array(z.object({ target: n, status: z.enum(['CANDIDATE','UNATTAINED','INSUFFICIENT_HISTORY']),
    percentile: n.nullable(), rolling: z.object({ tests: n, proposed: n, withDemand: n, reached: n, fill: rate }) })).length(4),
}).refine(d => d.options.every(o => (o.status === 'CANDIDATE') === (o.percentile !== null) &&
     (o.percentile === null || d.curve.some(c => c.percentile === o.percentile)) &&
     o.rolling.reached <= o.rolling.withDemand && o.rolling.withDemand <= o.rolling.proposed &&
     o.rolling.proposed <= o.rolling.tests) && d.options.some(o => o.target === 90));
const plan = z.object({
  service: calibration, serviceChecksum: checksum,
  status: z.literal('SIMULATION_ONLY'), realOrders: z.literal(false), inventoryEvidence: z.literal('CHALLENGE_INPUT_ONLY'),
  datasetId: z.literal('set-a'), storeId: z.string(), productId: z.string(), start: day, through: day, mode: z.enum(['AS_OF', 'POST_REVIEW']),
  configuration: z.object({ percentile: n, firstClose: day, holdingCents: n, missedCents: n, leadWeeks: n }),
  group: z.enum(['regular', 'intermittent', 'sparse']), quantile: z.number().min(0).max(1),
  scenarioVersion: z.literal('inventory.vn2.1'), scenarioIndex: checksum, protocol: checksum, modelChecksum: checksum,
  source: checksum, observedSnapshotChecksum: checksum, inputChecksum: checksum, outputChecksum: checksum,
  initial: position, initialLine: n, trials: z.array(z.object({ method,
    next: position.extend({ units: n, support: n.nullable(), fallback: z.boolean(), round: n, arrives: n }).nullable(),
    steps: z.array(z.object({ round: n, scored: z.boolean(), order: n, opening: n, received: n, sold: n, demand: n,
      missed: n, closing: n, costCents: n })).max(8),
    total: z.object({ ordered: n, holdingCents: n, missedCents: n, scoreCents: n, setupCents: n, unitsMissed: n, demand: n }),
  })).min(4).max(5),
});
type Scenario = z.infer<typeof plan>;
const start = '2024-04-14', last = '2024-06-09';
const money = (v: number) => (v / 100).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const percent = (v: number | null) => v === null ? '—' : fmt(v*100, 1) + '%';

function ServiceOptions({ data, choose, target, selectTarget }: { data: Scenario; choose: (p: string) => void;
    target: string; selectTarget: (t: string) => void }) {
  const s = data.service;
  const option = s.options.find(o => String(o.target) === target) ?? s.options[0];
  const selected = s.curve.find(o => o.percentile === option.percentile);
  const stats = option.rolling;
  const applied = selected && selected.percentile === data.configuration.percentile;
  return <section className="iv-panel">
    <div className="iv-bar">
      <div><h2>Chi phí và mức đáp ứng</h2>
        <p>Mô phỏng trên {s.periods} giai đoạn trước cuộc thi · {asDate(s.first)} – {asDate(s.cutoff)}</p></div>
      <Filter label="Mục tiêu đáp ứng" value={target} onChange={selectTarget}
        values={Object.fromEntries(s.options.map(o => [o.target, o.target + '%']))}/>
    </div>
    <div aria-live="polite">
      {selected ? <div className="iv-bar iv-map-actions">
        <div><b>Phân vị {selected.percentile}% có chi phí thấp nhất trong nhóm đạt mục tiêu trên lịch sử.</b>
          <p>Đáp ứng {percent(selected.fill)} · Thiếu {fmt(selected.missed)} trên {fmt(s.volume)} đơn vị ·
            Tổng phí mô phỏng {money(selected.scoreCents)} EUR.</p></div>
        {applied ? <Status tone="neutral">Đã chọn trong mô phỏng</Status> :
          <Button variant="primary" onClick={() => choose(String(selected.percentile))}>Thử phân vị {selected.percentile}%</Button>}
      </div> : <p className="iv-alignment">{option.status === 'INSUFFICIENT_HISTORY'
        ? 'Chưa đủ lịch sử để đề xuất phân vị. Cần ít nhất ' + s.minimumUnits + ' đơn vị và có bán trong ' + s.minimumActivePercent + '% số giai đoạn.'
        : 'Không phân vị nào được thử đạt mức ' + target + '% trên lịch sử. Chưa có phương án phù hợp.'}</p>}
      <p>Kiểm tra trên các kỳ kế tiếp · Có thể đề xuất trong {stats.proposed}/{stats.tests} kỳ.
        {stats.withDemand > 0 ? ' Đạt mục tiêu ở ' + stats.reached + '/' + stats.withDemand +
          ' kỳ có nhu cầu và có đề xuất. Tỷ lệ đáp ứng gộp ' + percent(stats.fill) + '.' :
          ' Chưa có kỳ đủ dữ liệu để đo tỷ lệ.'}</p>
    </div>
    <details><summary>So sánh tám phân vị và xem cách kiểm tra</summary>
      <p>Mức đáp ứng là số đơn vị bán được chia cho nhu cầu giả định, khác với phân vị dùng để đặt thử.
        Đây là kết quả hồi cứu của chính mã hàng này. Không bảo đảm mức phục vụ trong tương lai.</p>
      <div className="iv-scroll"><table>
        <thead><tr><th>Phân vị</th><th>Đáp ứng</th><th>Thiếu (đv)</th><th>Tổng phí (EUR)</th></tr></thead>
        <tbody>{s.curve.map(c => <tr key={c.percentile} data-focus={c.percentile === option.percentile}>
          <th>{c.percentile}%</th><td>{percent(c.fill)}</td><td>{fmt(c.missed)}</td><td>{money(c.scoreCents)}</td>
        </tr>)}</tbody></table></div>
      <p>Mười giai đoạn tách rời, mỗi giai đoạn tám tuần. Bắt đầu với tồn và hàng đang chuyển giả định bằng 0.
        Tính từ tuần 3 đến tuần 8. Lấy lượng bán lịch sử làm nhu cầu tham khảo.
        Để kiểm tra, chọn phân vị trên năm giai đoạn đầu rồi đo ở giai đoạn thứ sáu.
        Mở rộng thêm một giai đoạn mỗi lần tới kỳ cuối. Chỉ dùng dữ liệu đã biết khi chọn.</p>
      <p>Giao thức <code>{s.protocol}</code> · Lịch sử <code>{s.historySha256}</code></p>
    </details>
  </section>;
}

function Outcome({ data, selected, setSelected }: {
  data: Scenario; selected: string; setSelected: (method: string) => void;
}) {
  const trials = data.trials;
  const chosen = trials.find(t => t.method === selected) ?? trials[0];
  const count = chosen.steps.length;
  const review = data.mode === 'POST_REVIEW';
  const reference = trials[0];
  const cost = chosen.total.scoreCents - reference.total.scoreCents;
  const shortage = chosen.total.unitsMissed - reference.total.unitsMissed;
  const next = chosen.next;
  const name = (id: keyof typeof labels) => labels[id] + (id === 'custom' ? ' ' + data.configuration.percentile + '%' : '');
  const title = review ? 'Hậu kiểm · Tám tuần VN2' : 'Lượng đặt thử trước tuần ' + (count + 1);
  return <>
    {count < 6 && <section className="iv-panel">
      <h2>{title}</h2>
      <p>Đặt trước khi tuần bắt đầu, nhận trước lúc bán ở tuần {next?.arrives}. Đơn vị tính là sản phẩm.</p>
      <div className="iv-scroll"><table>
        <thead><tr><th>Phương án</th><th>Tồn còn</th><th>Về tuần này</th><th>Về tuần sau</th><th>Đặt thử</th><th>Số mẫu</th></tr></thead>
        <tbody>{trials.map(t => t.next && <tr key={t.method} data-focus={t.method === selected}>
          <th>{name(t.method)}</th><td>{fmt(t.next.balance)}</td><td>{fmt(t.next.transit1)}</td>
          <td>{fmt(t.next.transit2)}</td><td><b>{fmt(t.next.units)}</b></td><td>{fmt(t.next.support)}{t.next.fallback ? ' · Hạn chế' : ''}</td>
        </tr>)}</tbody>
      </table></div>
      <p>Phân vị theo lịch sử là {fmt(data.quantile * 100)}% cho nhóm này. Đơn mới không bù được thiếu hụt của hai tuần trước khi hàng về.</p>
    </section>}
    {count > 0 && <section className={'iv-panel' + (review ? ' iv-warning' : '')}>
      <div className="iv-bar">
        <h2>{review ? title : 'Mô phỏng đến tuần ' + count}</h2>
        <Filter label="Xem sổ mô phỏng" value={chosen.method} values={Object.fromEntries(trials.map(t => [t.method, name(t.method)]))}
          onChange={setSelected}/>
      </div>
      {review && <p><b>Đang dùng kết quả cả kỳ, bao gồm phần sau mốc chọn nếu có.</b> Đối chứng lấy từ sáu tệp đặt mẫu do tác giả công bố.</p>}
      {count >= 3 ? <>
        {chosen === reference ? <p>Đang xem phương án tham chiếu {name(reference.method)}.
          Chọn phương án khác trong sổ mô phỏng để xem chênh lệch chi phí và lượng thiếu.</p> :
          <p>So với {name(reference.method)} trong các tuần được chấm, {name(chosen.method)} có chi phí
          {' '}{cost === 0 ? 'bằng nhau' : (cost < 0 ? 'thấp hơn ' : 'cao hơn ') + money(Math.abs(cost)) + ' EUR'}
          {' '}và {shortage === 0 ? 'cùng số lượng thiếu' : (shortage < 0 ? 'thiếu ít hơn ' : 'thiếu nhiều hơn ') + fmt(Math.abs(shortage)) + ' sản phẩm'}.</p>}
        <div className="iv-scroll"><table>
          <thead><tr><th>Phương án</th><th>Đặt (đv)</th><th>Thiếu (đv)</th><th>Đáp ứng</th><th>Giữ hàng (EUR)</th><th>Thiếu hàng (EUR)</th><th>Tổng (EUR)</th></tr></thead>
          <tbody>{trials.map(t => <tr key={t.method} data-focus={t.method === chosen.method}>
            <th>{name(t.method)}</th><td>{fmt(t.total.ordered)}</td><td>{fmt(t.total.unitsMissed)}</td>
            <td>{percent(t.total.demand ? 1 - t.total.unitsMissed/t.total.demand : null)}</td>
            <td>{money(t.total.holdingCents)}</td><td>{money(t.total.missedCents)}</td><td><b>{money(t.total.scoreCents)}</b></td>
          </tr>)}</tbody>
        </table></div>
        <p>Chi phí và lượng thiếu tính từ tuần 3, lượng đặt tính từ tuần 1. Chi phí hai tuần đầu là {money(chosen.total.setupCents)} EUR cho mọi phương án.</p>
      </> : <p>Hai tuần đầu dùng tồn khởi tạo và hàng đã trên đường. Chưa đến kỳ tính điểm.</p>}
      <InventoryPlot days={chosen.steps.map(r => offset(start, 7 * r.round))} unit="Tồn cuối tuần · Đơn vị bán"
        label="Tồn cuối mỗi tuần của các phương án nhập hàng giả định" series={trials.map(t => ({
          name: name(t.method), color: colors[t.method], dashed: t.method === 'published', values: t.steps.map(r => r.closing),
        }))}/>
      <h3>{name(chosen.method)} · Sổ mô phỏng</h3>
      <div className="iv-scroll"><table>
        <thead><tr><th>Tuần</th><th>Đặt</th><th>Tồn đầu</th><th>Nhận</th><th>Cầu giả định</th><th>Bán</th><th>Thiếu</th><th>Tồn cuối</th></tr></thead>
        <tbody>{chosen.steps.map(r => <tr key={r.round}><th>{r.round}</th>
          <td>{r.round <= 6 ? fmt(r.order) : 'Kết thúc'}</td><td>{fmt(r.opening)}</td><td>{fmt(r.received)}</td>
          <td>{fmt(r.demand)}</td><td>{fmt(r.sold)}</td><td>{fmt(r.missed)}</td><td>{fmt(r.closing)}</td>
        </tr>)}</tbody>
      </table></div>
    </section>}
    <details className="iv-panel"><summary>Cách tính, dữ liệu và giới hạn</summary>
      <p>Cuộc thi lấy lượng bán công bố thay cho nhu cầu. Mức bán này có thể thấp hơn cầu thật khi hàng không sẵn có.
        Hàng đến đủ sau hai tuần. Không chuyển nhu cầu bị lỡ sang tuần sau. Phí giữ hàng là {money(data.configuration.holdingCents)} EUR
        cho mỗi sản phẩm còn cuối tuần và phí thiếu là {money(data.configuration.missedCents)} EUR mỗi sản phẩm thiếu.</p>
      <p>Trung bình 13 tuần hướng tới lượng bán ba tuần. Các cách theo phân vị ước tính phần thiếu ở tuần giao
        dựa trên những đoạn ba tuần còn hàng trong 52 tuần gần nhất. Nếu có dưới 12 đoạn thì dùng cả những tuần có cờ thiếu hàng.</p>
      <p>Phân vị theo chi phí là 5/6. Phân vị theo lịch sử chọn theo nhóm mức độ bán gián đoạn trên 10 giai đoạn đã kết thúc trước lượt đầu.
        Thay đổi phân vị tự chọn sẽ mô phỏng lại từ đầu.</p>
      <p>Nicolas Vandeput, SupChains · <a href="https://zenodo.org/records/23265416" target="_blank" rel="noreferrer">VN2 v1.0.1</a> ·
        CC BY 4.0. SmartStore đối chiếu bảng tuần do LemeBase chuyển đổi. Dòng khởi tạo {data.initialLine}.</p>
      <p>Trạng thái quan sát <code>{data.observedSnapshotChecksum}</code></p>
      <p>Giao thức <code>{data.protocol}</code> · Mô hình <code>{data.modelChecksum}</code></p>
      <p>Đầu vào <code>{data.inputChecksum}</code> · Kết quả <code>{data.outputChecksum}</code></p>
    </details>
  </>;
}

const defaults = { target: '90', percentile: '80', focus: 'historical' };
type Preferences = typeof defaults;

function Trial({ selection, state, navigate, prefs, save }: {
  selection: Selection; state: Detail['state']; navigate: Navigate;
  prefs: Preferences; save: (preferences: Preferences) => void;
}) {
  // The parent preserves planning choices for one store and SKU. Hindsight is local to this snapshot.
  const [review, setReview] = useState(false);
  const [published, showPublished] = useState(false);
  const { target, percentile, focus } = prefs;
  const choose = (p: string) => { showPublished(false); save({ ...prefs, percentile: p, focus: 'custom' }); };
  const select = (method: string) => {
    showPublished(method === 'published');
    if (method !== 'published') save({ ...prefs, focus: method });
  };
  const date = selection.date;
  const completed = span(start, date) / 7;
  const through = review ? last : date;
  const q = useQuery({
    queryKey: ['inventory-v1', 'vn2', state.checksum, selection.index, percentile, review], retry: false, staleTime: 0, gcTime: 30000,
    queryFn: async ({ signal }) => {
      const r = await fetchInventory('simulation', selection, plan, signal,
        { mode: 'VN2', snapshot: state.checksum, review, percentile: Number(percentile) });
      if (r.service.cutoff !== start || r.serviceChecksum !== r.service.checksum || r.source !== selection.index || r.storeId !== state.storeId || r.productId !== state.productId ||
          r.through !== through || r.mode !== (review ? 'POST_REVIEW' : 'AS_OF') || r.observedSnapshotChecksum !== state.checksum ||
          r.configuration.percentile !== Number(percentile) || r.configuration.firstClose !== start ||
          r.trials.some(t => t.steps.length !== (review ? 8 : completed)) ||
          r.trials.some(t => t.method === 'published') !== review) throw Error('Dữ liệu khác với mốc mô phỏng đã chọn.');
      return r;
    },
  });
  return <>
    <section className="iv-panel">
      <div className="iv-bar"><h2>VN2 · {state.storeId} · Mã {state.productId}</h2><Status tone="warning">Chỉ mô phỏng</Status></div>
      <p>Đã chốt {completed}/8 tuần · {asDate(date)}. Số dư và hàng đang chuyển ban đầu là giả định cuộc thi. Chưa có số đo tồn tại cửa hàng.</p>
      {q.data && <p>Khởi tạo · Tồn {fmt(q.data.initial.balance)} · Về tuần 1 là {fmt(q.data.initial.transit1)} · Về tuần 2 là {fmt(q.data.initial.transit2)}.</p>}
      <div className="iv-replay">
        <Button aria-label="Tuần trước" disabled={completed === 0} onClick={() => navigate({ date: offset(date, -7) })}><ArrowLeft size={16}/></Button>
        <Button variant="primary" disabled={completed === 8} onClick={() => navigate({ date: offset(date, 7) })}>Chốt thêm một tuần <ArrowRight size={16}/></Button>
        <Button onClick={() => { setReview(false); showPublished(false); save(defaults); navigate({ date: start }); }}><RotateCcw size={16}/> Về lúc đầu</Button>
        <Filter label="Phân vị tự chọn" value={percentile} onChange={choose}
          values={{ 50: '50%', 60: '60%', 70: '70%', 75: '75%', 80: '80%', 85: '85%', 90: '90%', 95: '95%' }}/>
        <label className="iv-check"><input type="checkbox" checked={review}
          onChange={e => { showPublished(false); setReview(e.target.checked); }}/>Hậu kiểm cả tám tuần</label>
      </div>
    </section>
    {q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()}/> : q.data ?
      <>
        <ServiceOptions data={q.data} target={target} selectTarget={target => save({ ...prefs, target })} choose={choose}/>
        <Outcome data={q.data} selected={review && published ? 'published' : focus} setSelected={select}/>
      </> : <Loading label="Đang tính lịch giao và tồn cuối tuần…"/>}
  </>;
}

export function WeeklyPlanning({ selection, navigate }: { selection: Selection; navigate: Navigate }) {
  const [prefs, save] = useState(defaults);
  const q = useInventory('replay', selection, detail);
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()}/>;
  if (!q.data) return <Loading label="Đang xác minh sổ theo tuần…"/>;
  const data = q.data;
  return selection.date < start || selection.date > last ?
    <section className="iv-panel"><h2>Kỳ mô phỏng VN2</h2>
      <p>Tình huống bắt đầu khi chốt ngày {asDate(start)}. Tồn khởi tạo cuộc thi chỉ được dùng trong mô phỏng.</p>
      <Button onClick={() => navigate({ date: start })}>Mở tuần khởi tạo</Button>
    </section> :
    <Trial key={data.state.checksum} selection={selection} state={data.state} navigate={navigate}
      prefs={prefs} save={save}/>;
}
