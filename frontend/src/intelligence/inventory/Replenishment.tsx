import { SalesAlignment } from './SalesAlignment';
import { Fragment, lazy, useEffect, useRef, useState, type FormEvent } from 'react';
import { z } from 'zod';
import { defaults, downloadPlan, fields, openPlan, policies, savedPlan, variantsFor, type PlanRecord } from './planReplay';
import { ArrowLeft, Download, FileUp, Play, RotateCcw } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../ui/primitives';
import { WeeklyPlanning } from './WeeklyPlanning';
import { InventoryPlot } from './InventoryPlot';
import { Filter, StockLabel } from './Catalog';
import { asDate, detail, fetchInventory, fmt, useInventory, type Detail, type Navigate, type Selection } from './contract';

const DeliveryCycle = lazy(() => import('./DeliveryCycle'));
const WeeklyLedger = lazy(() => import('./WeeklyLedger'));
const WeeklyCapacity = lazy(() => import('./WeeklyCapacity'));
const SimulationReview = lazy(() => import('./SimulationReview'));
const n = z.number().finite();
const metrics = z.object({
  orderedUnits: n, confirmedUnits: n, unconfirmedUnits: n, averageInventory: n, endingStock: n, serviceLevel: n, lostDemandUnits: n, ordersPlaced: n,
  fillRate: n.nullable(), stockoutDays: n, stockoutEpisodes: n, maximumInventory: n,
  coverageDays: n.nullable(), turnover: n.nullable(), holdingCost: n.nullable(), orderingCost: n.nullable(), shortageCost: n.nullable(),
});
const result = z.object({ unitAssumption: z.literal('ONE_FOR_ONE_UNVERIFIED'), status: z.literal('SIMULATION_ONLY'), realOrders: z.literal(false), initial: n, start: z.iso.date(),
  configuration: z.object({ samples: n, dailyDemand: n, leadTime: n, days: n, variability: n }),
  observedSnapshotChecksum: z.string(), outputChecksum: z.string(), inputChecksum: z.string(), seed: n,
  forecastReference: z.object({ index: z.string(), model: z.string(), statistic: z.enum(['point', 'q90']), units: n,
    origin: z.iso.date(), cutoff: z.iso.date(), horizon: z.literal(7), target: z.literal('OBSERVED_SALES'),
    evidence: z.literal('EXPLORATORY') }).optional(),
  modelVersion: z.string(), scenarioVersion: z.string(), assumptions: z.array(z.string()), eligibleHistory: n, totalHistory: n,
  origins: z.record(z.string(), z.string()), scenarios: z.array(z.object({
    id: z.string(), outputChecksum: z.string().regex(/^[0-9a-f]{64}$/), title: z.string(), firstSample: metrics, policy: z.object({ policy: z.enum(Object.keys(policies) as (keyof typeof policies)[]),
      leadTime: n, delay: n, quantity: n, point: n, safety: n, maximum: n, period: n }),
    distribution: z.object({ mean: z.object({ lostDemandUnits: n, endingStock: n, averageInventory: n, serviceLevel: n,
      orderedUnits: n, confirmedUnits: n, holdingCost: n.nullable(), shortageCost: n.nullable(),
      orderingCost: n.nullable() }), range95: z.tuple([n, n]).nullable(),
      pairedLoss: z.object({ estimate: n, mc95: z.tuple([n, n]).nullable() }),
      halfRunMeanDifference: n.nullable() }),
    openingOrder: z.object({ orderedUnits: n, confirmedUnits: n, lead: n }),
    daily: z.array(z.object({ date: z.iso.date(), closingStock: n, demandUnits: n, receivedUnits: n, lostDemandUnits: n,
      orderedUnits: n, confirmedUnits: n, pendingUnits: n })),
  })).length(3) });
type Result = z.infer<typeof result>;
export type PlanSelection = { run: Result; plan: PlanRecord; scenario: Record<string,unknown> };
const metricNames = {
  lostDemandUnits: 'Nhu cầu chưa đáp ứng', stockoutDays: 'Ngày thiếu', stockoutEpisodes: 'Đợt thiếu',
  fillRate: 'Tỷ lệ đáp ứng số lượng', serviceLevel: 'Tỷ lệ ngày đủ hàng', averageInventory: 'Tồn trung bình',
  maximumInventory: 'Tồn lớn nhất', endingStock: 'Tồn cuối', coverageDays: 'Số ngày đủ dùng cuối kỳ', turnover: 'Vòng quay theo lượng',
  ordersPlaced: 'Số đơn mô phỏng', orderedUnits: 'Lượng đã đặt', confirmedUnits: 'Lượng được xác nhận',
  unconfirmedUnits: 'Lượng chưa được cấp', holdingCost: 'Chi phí lưu kho', orderingCost: 'Chi phí đặt',
  shortageCost: 'Chi phí thiếu hàng',
} as const;
function Sensitivity({ run }: { run: Result }) {
  const stress = run.scenarios.some(s => ['S4', 'S5', 'S9'].includes(s.id));
  const costs = (['holdingCost', 'orderingCost', 'shortageCost'] as const)
    .filter(key => run.scenarios.some(s => s.distribution.mean[key] !== null));
  return <section className="iv-panel" aria-label="So sánh trung bình">
    <h2>Trung bình qua {run.configuration.samples} lần lấy mẫu</h2>
    <p>Kết quả mô phỏng {run.configuration.days} ngày, tính theo đơn vị bán. A là phương án tham chiếu.
      {stress ? ' Có phương án thay đổi cả nhu cầu. Không thể quy hết chênh lệch cho cách đặt hàng.' :
        ' Các phương án dùng chung từng mẫu nhu cầu.'}</p>
    <div className="iv-scroll" tabIndex={0} role="region" aria-label="So sánh lượng thiếu và lượng tồn">
      <table><thead><tr><th>Phương án</th><th>Thiếu</th><th>Thiếu so với A</th><th>Tồn trung bình</th>
        <th>Ngày đủ hàng</th><th>Lượng đặt</th><th>Được cấp</th><th>Tồn cuối</th></tr></thead>
        <tbody>{run.scenarios.map(({ id, title, policy, distribution }, i) => {
          const { mean, pairedLoss: { estimate } } = distribution;
          const label = id.length === 1 || id === 'S0' ? policies[policy.policy] +
            (policy.policy === 'none' ? '' : ' · ' + policy.leadTime + ' ngày') : title;
          return <tr key={id}><th scope="row">{'ABC'[i]} · {label}</th><td>{fmt(mean.lostDemandUnits)}</td>
            <td>{!i ? 'Tham chiếu' : estimate === 0 ? 'Bằng A' :
              (estimate > 0 ? 'Nhiều hơn ' : 'Ít hơn ') + fmt(Math.abs(estimate), 3)}</td>
            <td>{fmt(mean.averageInventory)}</td><td>{fmt(mean.serviceLevel * 100, 1)}%</td>
            <td>{fmt(mean.orderedUnits)}</td><td>{fmt(mean.confirmedUnits)}</td><td>{fmt(mean.endingStock)}</td></tr>;
        })}</tbody>
      </table>
    </div>
    <p>Đối chiếu lượng thiếu với lượng tồn phải giữ và lượng đặt. Quy đổi 1:1 giữa tồn và bán là giả định.</p>
    {costs.length > 0 && <>
      <h3>Chi phí trung bình theo giả định</h3>
      <p>Chỉ hiển thị thành phần đã nhập, cùng một đơn vị tiền cho cả ba phương án.</p>
      <div className="iv-scroll" tabIndex={0} role="region" aria-label="Chi phí mô phỏng trung bình">
        <table><thead><tr><th>Thành phần</th><th>A</th><th>B</th><th>C</th></tr></thead>
          <tbody>{costs.map(key => <tr key={key}><th scope="row">{metricNames[key]}</th>
            {run.scenarios.map(row => <td key={row.id}>{fmt(row.distribution.mean[key])}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
    </>}
    <details><summary>Độ nhạy và sai số lấy mẫu</summary>
      <p>Khoảng phân vị 95% cho biết mức biến động của số đơn vị thiếu trong mô phỏng.
        Từ 30 mẫu, khoảng 95% của chênh lệch trung bình chỉ đo sai số lấy mẫu.</p>
      {run.scenarios.map(({ id, distribution: d }, i) => <div className="iv-anomaly" key={id}>
        <b>{'ABC'[i]} · Lượng thiếu trong khoảng {d.range95?.map(v => fmt(v)).join(' – ')}</b>
        {i > 0 && <p>Chênh lệch trung bình so với A {fmt(d.pairedLoss.estimate, 3)} đơn vị
          {d.pairedLoss.mc95 && ' · Khoảng 95% từ ' + d.pairedLoss.mc95.map(x => fmt(x, 3)).join(' đến ')}</p>}
        <p>Chênh lệch tuyệt đối với trung bình của nửa số mẫu đầu {fmt(d.halfRunMeanDifference, 3)} đơn vị.</p>
      </div>)}
    </details>
  </section>;
}

function Comparison({ run }: { run: Result }) {
  const [view, setView] = useState('0');
  const runs = run.scenarios, multiple = run.configuration.samples > 1;
  const selected = runs[Number(view)];
  const colors = ['traffic', 'inventory', 'sales'] as const;
  const letters = ['A', 'B', 'C'];
  function rule({ policy: k, point, safety, quantity, maximum, period }: Result['scenarios'][number]['policy']) {
    switch (k) {
      case 'fixed': return 'Một lần · ' + quantity;
      case 'reorder': return 'Ngưỡng ' + (point + safety) + ' · Đặt ' + quantity;
      case 'periodic': return 'Mỗi ' + period + ' ngày · Đích ' + maximum;
      case 'minmax': return 'Từ ' + point + ' đến ' + maximum;
      case 'none': return 'Không bổ sung';
      default: return policies[k] + ' · Dự trữ ' + safety;
    }
  }
  return <>
    {multiple && <Sensitivity run={run}/>}
    <section className="iv-panel"><h2>So sánh tồn cuối ngày</h2>
      {multiple && <p>Biểu đồ, bảng chi tiết và nhật ký dưới đây minh họa <b>lần lấy mẫu đầu tiên</b>.</p>}
      <p>Tồn đầu {run.initial} · Nhu cầu {fmt(run.configuration.dailyDemand)} đơn vị/ngày
        {run.forecastReference ? ' từ dự báo LightGBM 7 ngày' : run.origins.dailyDemand === 'ESTIMATED' ? ' ước tính từ ' + run.eligibleHistory + '/' + run.totalHistory + ' ngày có bán ghi nhận và tồn dương' : ' theo giả định'}.</p>
      {run.forecastReference && <p className="iv-note">
        {run.forecastReference.statistic === 'point' ? 'Trung bình' : 'Phân vị 90%'} của tổng bán 7 ngày tới
        là {fmt(run.forecastReference.units)} đơn vị. Kịch bản chia đều theo ngày và làm tròn lũy kế.
        Đây là giả định về nhu cầu, có thể thấp khi hàng đã hết.
      </p>}
      <InventoryPlot label="Tồn cuối mỗi ngày theo ba phương án nhập hàng" unit="Đơn vị bán"
        days={runs[0].daily.map(d => d.date)} series={runs.map((s, i) =>
          ({ name: letters[i] + ' · ' + (s.id.length === 1 ? policies[s.policy.policy] : s.id), values: s.daily.map(d => d.closingStock), color: colors[i], dashed: i === 1 }))}/>
      <div className="iv-scroll"><table><thead><tr><th>Chỉ số</th>{runs.map((s, i) =>
        <th key={s.id}>{letters[i]} · {s.title}</th>)}</tr></thead>
        <tbody><tr><th>Quy tắc áp dụng</th>{runs.map(s => <td key={s.id}>{rule(s.policy)}</td>)}</tr>
          <tr><th>Đặt ngay lúc chốt</th>{runs.map(s => <td key={s.id}>{fmt(s.openingOrder.orderedUnits)}</td>)}</tr>
          <tr><th>Xác nhận lúc chốt</th>{runs.map(s => <td key={s.id}>{fmt(s.openingOrder.confirmedUnits)}</td>)}</tr>
          <tr><th>Thời gian giao cơ sở</th>{runs.map(s => <td key={s.id}>{fmt(s.policy.leadTime + s.policy.delay)} ngày</td>)}</tr>
          {Object.entries(metricNames).map(([key, name]) => {
            const k = key as keyof typeof metricNames;
            const rate = k === 'fillRate' || k === 'serviceLevel';
            if (runs.every(s => s.firstSample[k] === null)) return null;
            return <tr key={key}><th>{name}</th>{runs.map(s => {
              const v = s.firstSample[k];
              return <td key={s.id}>{v !== null && rate ? fmt(100 * v, 1) + '%' : fmt(v)}</td>;
            })}</tr>;
          })}
        </tbody>
      </table></div>
      <p className="iv-note">A là phương án mô phỏng tham chiếu. Ngày thiếu có nhu cầu chưa đáp ứng.</p>
    </section>
    <section className="iv-panel"><div className="iv-bar"><h2>Nhật ký mô phỏng</h2>
      <Filter label="Phương án" value={view} values={Object.fromEntries(runs.map((s, i) => [i, letters[i] + ' · ' + s.title]))} onChange={setView}/></div>
      <div className="iv-scroll"><table><thead><tr><th>Ngày</th><th>Nhận</th><th>Cầu</th><th>Thiếu</th><th>Tồn cuối</th><th>Đặt thêm</th><th>Xác nhận</th><th>Đang chuyển</th></tr></thead>
        <tbody>{selected.daily.map(d => <tr key={d.date}><td>{asDate(d.date)}</td><td>{d.receivedUnits}</td><td>{d.demandUnits}</td>
          <td>{d.lostDemandUnits}</td><td>{d.closingStock}</td><td>{d.orderedUnits}</td><td>{d.confirmedUnits}</td><td>{d.pendingUnits}</td></tr>)}</tbody>
      </table></div>
      <details><summary>Giả định và bằng chứng để phát lại</summary>
        {run.assumptions.map(a => <p key={a}>{a}</p>)}
        <p>{run.scenarioVersion} · {run.modelVersion} · Hạt giống {run.seed}</p>
        {run.forecastReference && <p>Chốt huấn luyện {asDate(run.forecastReference.cutoff)}
          {' · '}Mô hình <code>{run.forecastReference.model}</code> · Chỉ mục <code>{run.forecastReference.index}</code></p>}
        <p>Trạng thái quan sát <code>{run.observedSnapshotChecksum}</code></p>
        <p>Đầu vào <code>{run.inputChecksum}</code></p><p>Đầu ra <code>{run.outputChecksum}</code></p>
      </details>
    </section>
  </>;
}
function Planning({ selection, data, navigate }: { selection: Selection; data: Detail; navigate: Navigate }) {
  const [values, setValues] = useState(defaults);
  const [statistic, setStatistic] = useState('history');
  const forecast = data.predictions.current.find(row => row.horizon === 7);
  const useForecast = forecast !== undefined && statistic !== 'history';
  const [policy, setPolicy] = useState('reorder');
  const [b, changeB] = useState('S3'), [c, changeC] = useState('S9');
  const [choices, setChoices] = useState({ B: { policy: 'reorder', leadTime: '1' }, C: { policy: 'reorder', leadTime: '7' } });
  const variants = variantsFor(policy);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<PlanSelection>();
  const [pending, setPending] = useState<PlanRecord>();
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const { state: s, dailyPlanning } = data;
  const manualOnly = !useForecast && !dailyPlanning?.canEstimate;
  useEffect(() => () => controller.current?.abort(), []);
  function clear(keepPlan = false) {
    controller.current?.abort();
    setRunning(false);
    setOutcome(undefined);
    if (!keepPlan) setPending(undefined);
    setError('');
  }
  function reset() {
    setChoices({ B: { policy: 'reorder', leadTime: '1' }, C: { policy: 'reorder', leadTime: '7' } });
    clear(); setStatistic('history'); setValues(defaults()); setPolicy('reorder'); changeB('S3'); changeC('S9');
  }
  function compareLeads() {
    clear();
    setValues({ ...defaults(), days:'7', period:'4' });
    setPolicy('forecast');
    changeB('custom');
    changeC('custom');
    setChoices({ B:{policy:'forecast',leadTime:'1'}, C:{policy:'forecast',leadTime:'7'} });
  }
  async function restore(upload: File) {
    clear();
    const active = new AbortController();
    controller.current = active;
    try {
      const doc = await openPlan(upload, data, selection.index);
      if (active.signal.aborted) return;
      const next = defaults();
      for (const [key, value] of Object.entries(doc.numbers)) next[key] = String(value);
      setValues(next);
      setPolicy(doc.policy);
      setStatistic(doc.forecast?.statistic ?? 'history');
      changeB(doc.b);
      changeC(doc.c);
      setChoices({ B: { policy: doc.B?.policy ?? 'reorder', leadTime: String(doc.B?.leadTime ?? 1) },
        C: { policy: doc.C?.policy ?? 'reorder', leadTime: String(doc.C?.leadTime ?? 7) } });
      setPending(doc);
    } catch (e) {
      if (!active.signal.aborted) setError(e instanceof Error ? e.message : 'Không mở được tệp.');
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clear(true);
    if (b === c && (b !== 'custom' || (choices.B.policy === choices.C.policy && choices.B.leadTime === choices.C.leadTime))) { setError('Hãy chọn hai thay đổi khác nhau để so sánh.'); return; }
    if (Number(values.minimum) > Number(values.quantity)) { setError('Lượng tối thiểu vượt lượng đặt.'); return; }
    if (values.capacity && Number(values.capacity) < (s.onHand ?? 0)) { setError('Sức chứa thấp hơn số tồn đầu kỳ.'); return; }
    const active = new AbortController();
    controller.current = active;
    const numbers = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)]));
    if (useForecast) {
      numbers.days = 7;
      delete numbers.dailyDemand;
    }
    setRunning(true);
    try {
      const alternatives: Record<string, { policy: string; leadTime: number }> = {};
      function option(id: 'B' | 'C', value: string) {
        if (value !== 'custom') return value;
        alternatives[id] = { policy: choices[id].policy, leadTime: Number(choices[id].leadTime) };
        return id;
      }
      const scenarios = ['S0', option('B', b), option('C', c)];
      const forecastInput = useForecast ? { statistic, index: data.predictions.checksum, model: forecast.model } : undefined;
      const scenario = { ...numbers, policy, scenarios,
        ...(forecastInput && { forecastInput }),
        ...(Object.keys(alternatives).length > 0 && { alternatives }) };
      const run = await fetchInventory('simulation', selection, result, active.signal, scenario);
      if (active.signal.aborted) return;
      if (useForecast && (run.forecastReference?.statistic !== statistic || run.forecastReference.index !== data.predictions.checksum ||
          run.forecastReference.model !== forecast.model || run.forecastReference.origin !== s.businessDate ||
          run.forecastReference.cutoff > s.businessDate || run.configuration.days !== 7)) throw new Error('Dự báo đã đổi, cần chọn lại.');
      if (run.observedSnapshotChecksum !== s.checksum) throw new Error('Trạng thái đầu kỳ đã đổi, cần tải lại.');
      const plan = savedPlan({
        schema: 'inventory.plan.1', mode: run.status, dataset: s.datasetId, store: s.storeId,
        sku: s.productId, channel: s.channelId, date: s.businessDate, revision: s.sourceRevision, index: selection.index,
        snapshot: s.checksum, policy, b, c, numbers, forecast: forecastInput, ...alternatives,
        version: run.scenarioVersion, inputChecksum: run.inputChecksum, outputChecksum: run.outputChecksum,
      });
      if (pending && (plan.version !== pending.version || plan.inputChecksum !== pending.inputChecksum ||
          plan.outputChecksum !== pending.outputChecksum)) {
        throw new Error('Kết quả tính lại không khớp tệp. Kiểm tra phiên bản và thông số trước khi so sánh.');
      }
      setOutcome({ run, plan, scenario });
    } catch (e) {
      if (!active.signal.aborted) setError(e instanceof Error ? e.message : 'Không chạy được mô phỏng.');
    } finally { if (!active.signal.aborted) setRunning(false); }
  }
  const field = (key: keyof typeof fields) => {
    const [label, min, max, initial] = fields[key];
    return <label key={key}>{label}<input type="number" min={min} max={max} step={key === 'dailyDemand' || key.endsWith('Cost') ? 0.01 : 1}
      value={values[key]} required={initial !== '' || (key === 'dailyDemand' && manualOnly)}
      placeholder={key === 'dailyDemand' ? manualOnly ? 'Nhập giả định' : 'Ước tính nếu để trống' : 'Chưa có'}
      onChange={e => { clear(); setValues({ ...values, [key]: e.target.value }); }}/></label>;
  };
  function custom(id: 'B' | 'C') {
    const choice = choices[id];
    const update = (v: Partial<typeof choice>) => {
      clear();
      setChoices({ ...choices, [id]: { ...choice, ...v } });
    };
    return <>
      <Filter label={id + ' · Chính sách'} value={choice.policy} values={policies} onChange={policy => update({ policy })}/>
      <label>{id} · Giao sau (ngày)<input type="number" min={1} max={30} step={1} required
        value={choice.leadTime} onChange={e => update({ leadTime: e.target.value })}/></label>
    </>;
  }
  const allowed = dailyPlanning?.allowed;
  return <>
    <section className="iv-panel">
      <div className="iv-bar"><h2>{s.productId} <StockLabel status={s.inventoryStatus} threshold={s.forecast.threshold}/></h2><Status tone="warning">Chỉ mô phỏng</Status></div>
      {s.channelId !== '-' && <p>Kênh {s.channelId} · {s.storeId}</p>}
      <p>Tồn đầu lấy từ {asDate(s.businessDate)} · {fmt(s.onHand)} đơn vị. Chọn ngày phía trên để thay đổi mốc.</p>
      {!allowed ? <p role="status">Chưa đủ số tồn theo ngày đã xác minh để chạy. Cần kiểm tra nguồn hoặc chọn một kỳ có số tồn không âm.</p> :
        <form className="iv-plan" onSubmit={submit}>
          <SalesAlignment data={data} planning/>
          {forecast && dailyPlanning.canEstimate && <div className="iv-actions">
            <Button type="button" onClick={compareLeads}>Dùng mẫu giao sau 1, 3 và 7 ngày</Button>
            <p className="iv-note">Đặt lại thông số cho một tuần, bỏ số liệu tự nhập. Cả ba lịch dùng
              {useForecast ? ' dự báo đang chọn' : ' lịch sử bán'}, chu kỳ 4 ngày và 1 đơn vị dự trữ.</p>
          </div>}
          {manualOnly && <aside className="iv-alignment iv-warning" aria-label="Cần nhu cầu giả định">
            <b>Nhập nhu cầu giả định để so sánh</b>
            <p>Có {dailyPlanning.eligibleHistory}/{dailyPlanning.totalHistory} ngày vừa ghi nhận lượng bán vừa có tồn dương.
              Chưa đủ lịch sử liên tục để ước tính. Ngày thiếu bản ghi không được tính là bán 0.</p>
          </aside>}
          <div className="iv-fields">
            <Filter label="A · Chính sách tham chiếu" value={policy} values={policies} onChange={v => {
              clear(); setPolicy(v);
              if (v === 'none' || b === 'S2' || c === 'S2') { changeB('custom'); changeC('custom'); }
            }}/>
            <Filter label="B · Thay đổi thứ nhất" value={b} values={variants} onChange={v => { clear(); changeB(v); }}/>
            <Filter label="C · Thay đổi thứ hai" value={c} values={variants} onChange={v => { clear(); changeC(v); }}/>
            {b === 'custom' && custom('B')}{c === 'custom' && custom('C')}
            {forecast && <Filter label="Nguồn nhu cầu" value={statistic} values={{
              history: 'Lịch sử hoặc tự nhập',
              point: 'Trung bình dự báo · ' + fmt(forecast.point) + ' đơn vị / 7 ngày',
              q90: 'Phân vị 90% · ' + fmt(forecast.q90) + ' đơn vị / 7 ngày',
            }} onChange={value => { clear(); setStatistic(value); }}/>}
            {!useForecast && field('days')}{field('leadTime')}{field('quantity')}{field('point')}{field('safety')}{!useForecast && field('dailyDemand')}
          </div>
          <details><summary>Chu kỳ, giới hạn, độ trễ và chi phí giả định</summary><div className="iv-fields">
            {field('period')}{field('minimum')}{field('maximum')}{field('capacity')}{field('variability')}{field('samples')}{field('seed')}
            {field('holdingCost')}{field('orderCost')}{field('shortageCost')}
          </div><p>Nhập chi phí cùng một đơn vị tiền giả định. Khi lấy nhiều mẫu, hệ thống lấy lại mức bán từ ngày có tồn dương hoặc giữ mức cầu đã nhập.</p></details>
          <p className="iv-note">B và C dùng chung các thông số của A trừ những mục đã chọn thay đổi. Quy tắc theo điểm đặt lại cộng thêm tồn an toàn vào ngưỡng.</p>
          <p className="iv-note">{useForecast ? 'Chỉ mô phỏng đúng 7 ngày sau mốc chốt. Dùng dự báo bán làm giả định và chia đều theo ngày. Khi lấy nhiều mẫu chỉ độ trễ giao có thể thay đổi.' :
            manualOnly ? 'Mức cầu do bạn nhập chỉ dùng để thử, chưa có dự báo từ lịch sử.' :
            'Thông số lập kế hoạch là giả định. Bỏ trống nhu cầu để ước tính từ lịch sử.'} Không tạo đơn mua thật.</p>
          {pending && !error && <p role="status" className="iv-note">{outcome ?
            'Đã tính lại. Phiên bản, dữ liệu đầu vào và kết quả đều khớp với tệp.' :
            'Đã nạp thông số. Bấm phát lại để đối chiếu. Sửa thông số sẽ tạo kịch bản mới.'}</p>}
          {error && <p role="alert">{error}</p>}
          <div className="iv-actions"><Button variant="primary" type="submit" disabled={running}><Play size={17}/>{running ? 'Đang tính…' :
            pending ? 'Phát lại và đối chiếu' : 'So sánh 3 phương án'}</Button>
            <Button type="button" onClick={reset}><RotateCcw size={16}/> Khôi phục</Button>
            <input type="file" accept=".json,application/json" hidden ref={file} aria-label="Tệp mô phỏng"
              onChange={e => {
                const upload = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (upload) void restore(upload);
              }}/>
            <Button type="button" onClick={() => file.current?.click()}><FileUp size={16}/>Mở kịch bản</Button>
            {outcome && <Button type="button" onClick={() => downloadPlan(outcome.plan)}>
              <Download size={16}/>Lưu kịch bản</Button>}
          </div>
          <p className="iv-note">Tệp JSON lưu mã hàng, ngày, thông số, chi phí giả định nếu có và mã đối chiếu.
            Mở lại ở cùng mặt hàng và ngày để tính lại trên máy. Tệp không chứa dữ liệu giao dịch.</p>
        </form>}
    </section>
    {outcome && <Fragment key={outcome.run.outputChecksum}>
      <SimulationReview selection={outcome} navigate={navigate}/>
      <Comparison run={outcome.run}/>
    </Fragment>}
  </>;
}

export function Replenishment({ selection, navigate, capacity }: { selection: Selection; navigate: Navigate; capacity: boolean }) {
  const weekly = selection.dataset === 'set-a';
  const cycle = selection.dataset === 'bhagwati';
  const q = useInventory('replay', selection, detail, !weekly && !cycle);
  const Shop = capacity ? WeeklyCapacity : WeeklyLedger;
  return <>
    <button className="iv-link" onClick={() => navigate({ tab: 'product' }, true)}><ArrowLeft size={16}/> Xem số liệu đã ghi nhận</button>
    {selection.dataset === 'test-shop' && <div className="iv-actions">
      <Button aria-pressed={!capacity} variant={!capacity ? 'primary' : undefined}
        onClick={() => navigate({ capacity:undefined },true)}>Một mã hàng</Button>
      <Button aria-pressed={capacity} variant={capacity ? 'primary' : undefined}
        onClick={() => navigate({ capacity:'1' },true)}>Chia hàng cho cửa hàng</Button>
    </div>}
    {cycle ? <DeliveryCycle selection={selection}/> : weekly ? <WeeklyPlanning key={[selection.store, selection.sku].join('/')} selection={selection} navigate={navigate}/> :
      q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()}/> : q.data ?
      selection.dataset === 'test-shop' ?
      <Shop key={[q.data.state.checksum,q.data.predictions.status,q.data.predictions.checksum].join('/')}
        data={q.data} selection={selection} navigate={navigate}/> :
      <Planning key={q.data.state.checksum + '/' + q.data.predictions.checksum} selection={selection} data={q.data} navigate={navigate}/> : <Loading label="Đang xác minh tồn đầu kỳ…"/>}
  </>;
}
