import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { ArrowLeft, ChevronLeft, ChevronRight, Search, Shirt } from 'lucide-react';
import { Button, Empty, ErrorState, Loading, Status } from '../../ui/primitives';
import { Filter } from './Catalog';
import { ClosingDate } from './ClosingDate';
import { asDate, fmt, queryString, resource, type Navigate, type Query } from './contract';

const first = '2022-09-01', last = '2026-08-18';
const names = { same: 'Trong ngày', day1: 'Sau 1 ngày', day3: 'Sau 3 ngày', day7: 'Sau 7 ngày',
  all: 'Kể cả dòng mua giống nhau', credit: 'Nhập lại toàn bộ dòng bán âm' };
const types = { Sales: 'Bán', NetUnits: 'Bán âm', ReplenishmentOrder: 'Ghi mua' };
const day = z.iso.date().refine(v => v >= first && v <= last);
const count = z.number().int().nonnegative();
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const code = z.string().regex(/^A-[A-F0-9]{14}$/);
const header = z.object({ version: z.literal('inventory.api.1'), dataset: z.literal('apparel'),
  evidence: z.literal('PUBLIC_RESEARCH_DATA'), release: z.literal('NONCOMMERCIAL_RESEARCH_ONLY'),
  license: z.literal('CC-BY-NC-SA-4.0'), licenseUrl: z.literal('https://creativecommons.org/licenses/by-nc-sa/4.0/'),
  attribution: z.string().min(1), source: z.url(), revision: z.literal('kaggle-11707071-v2'), model: z.literal('inventory.apparel.1'), precision: z.literal('DAY'), index: digest });
const catalog = header.extend({ data: z.object({
  first: z.literal(first), last: z.literal(last), store: z.literal('APPAREL'), license: z.literal('CC-BY-NC-SA-4.0'),
  date: day, page: count.positive(), size: z.literal(20), total: count, items: z.array(z.object({
    sku: code, first: day, last: day, entries: count.positive(),
  })).max(20),
}) });
const comparison = z.object({ id: z.enum(Object.keys(names) as (keyof typeof names)[]), delay: count,
  pooled: count, minimum: count, hiddenByPooling: count, assumedArrivals: count, pending: count,
  repeated: count, credits: count, sales: count, bySize: z.array(z.object({ size: count, minimum: count,
    bindingDay: day.nullable() })).length(8) });
const replay = header.extend({ data: z.object({
  date: day, mode: z.literal('AS_OF'), store: z.literal('APPAREL'), sku: code,
  state: z.object({ inventoryStatus: z.literal('UNKNOWN_INVENTORY'), onHand: z.null(),
    knownReceipts: z.null(), physicalReceiptConfirmed: z.literal(false), sourceQuality: z.literal('MOVEMENTS_ONLY'),
    productId: code, businessDate: day, knownAt: day, checksum: digest }),
  timeline: z.array(z.object({ day, purchases: count.nullable(), sales: count.nullable(), snapshot: digest,
    review: z.object({ verification: z.string(), explanations: z.array(z.string()), workItemId: z.string(),
      alertId: z.string(), decisionId: z.string(), owner: z.null(), status: z.literal('OPEN') }).nullable() })).min(1).max(64),
  movements: z.array(z.object({ day, quantity: z.number().int(), sizes: z.array(z.number().int()).length(8),
    kind: z.enum(['Sales','NetUnits','ReplenishmentOrder']), valueStatus: z.enum(['UNVERIFIED', 'OBSERVED']),
    reference: z.string().regex(/^(sales|purchases)\.csv#\d+$/), file: digest, checksum: digest })).min(1).max(64),
  simulation: z.object({ mode: z.literal('SIMULATION_ONLY'), scenarioVersion: z.literal('apparel.opening.1'),
    realOrders: z.literal(false), physicalValidation: z.literal(false), inputChecksum: digest, outputChecksum: digest,
    observedSnapshotChecksum: digest, comparison: z.array(comparison).length(6) }),
}) });
type Frame = z.infer<typeof replay>['data'];
function useMovements<T>(route: string, args: Query, schema: z.ZodType<T>, matches: (v: T) => boolean, enabled = true) {
  const uri = resource + route + '.json?' + queryString({ dataset: 'apparel', ...args });
  return useQuery({ queryKey: ['inventory-apparel', uri], enabled, retry: false, staleTime: 0, gcTime: 30000,
    queryFn: async ({ signal }) => {
      const res = await fetch(uri, { signal });
      if (!res.ok) throw new Error(res.status === 503 ?
        'Chỉ mục tùy chọn chưa sẵn sàng. Dành riêng cho nghiên cứu phi thương mại. Chuẩn bị bằng npm run retail:inventory:apparel -- --fetch' :
        'Vui lòng chọn lại ngày hoặc mã áo trong danh mục.');
      const parsed = schema.safeParse(await res.json());
      if (!parsed.success || !matches(parsed.data)) throw new Error('Dữ liệu không khớp phiên bản, mã áo hoặc ngày đã chọn.');
      return parsed.data;
    } });
}
function SearchBox({ query, change }: { query: string; change: (s: string) => void }) {
  const [value, setValue] = useState(query);
  return <form onSubmit={e => { e.preventDefault(); change(value); }}>
    <label>Tìm một phần mã áo<span className="iv-input">
      <input type="search" placeholder="Ví dụ 6973" value={value} maxLength={16} autoComplete="off"
        pattern="[A-F0-9\-]*" title="Dùng chữ A đến F, số hoặc dấu gạch ngang"
        onChange={e => { setValue(e.target.value.toUpperCase()); if (!e.target.value) change(''); }}/>
      <button type="submit" aria-label="Tìm mã áo"><Search size={17}/></button>
    </span></label>
  </form>;
}

function Opening({ data, rule, navigate }: { data: Frame; rule?: string; navigate: Navigate }) {
  const rows = data.simulation.comparison;
  const chosen = rows.find(r => r.id === rule) ?? rows[0];
  const ceiling = Math.max(1, ...rows.flatMap(r => r.bySize.map(s => s.minimum)));
  return <section className="iv-panel">
    <div className="iv-bar"><h2>Tối thiểu cần có đầu kỳ</h2><Status tone="warning">Chỉ mô phỏng</Status></div>
    <p>Nếu chỉ có các dòng đã ghi, cần sẵn bao nhiêu áo để đáp ứng lượng bán mỗi ngày? Chọn thời điểm có thể sử dụng hàng mua.</p>
    <div className="iv-grid iv-anomaly">
      <div className="iv-scroll"><table>
        <thead><tr><th>Giả định hàng về</th><th>Gộp cỡ</th><th>Tách cỡ</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id} data-focus={r.id === chosen.id}>
          <td><button className="iv-link" aria-pressed={r.id === chosen.id}
            onClick={() => navigate({ apRule: r.id })}>{names[r.id]}</button></td>
          <td>{fmt(r.pooled)}</td><td><b>{fmt(r.minimum)}</b></td>
        </tr>)}</tbody>
      </table></div>
      <div>
        <h3 aria-live="polite">{names[chosen.id]} · {fmt(chosen.minimum)} áo theo từng cỡ</h3>
        <p>Gộp tất cả cỡ làm giảm mức tối thiểu {fmt(chosen.hiddenByPooling)} áo. Ngày bên phải là lần đầu cần đủ mức này ở từng cỡ.</p>
        <div className="iv-sizes">{chosen.bySize.map(row => <div key={row.size}>
          <span>Cỡ {row.size}</span><progress max={ceiling} value={row.minimum} aria-label={'Cỡ ' + row.size + ' cần ' + row.minimum + ' áo'}/>
          <b>{row.minimum}</b><span>{row.bindingDay ? asDate(row.bindingDay) : '—'}</span>
        </div>)}</div>
      </div>
    </div>
    <p>Đã tính {fmt(chosen.sales)} áo bán theo dòng dương, {fmt(chosen.assumedArrivals)} áo giả định về kịp ngày chốt,
      {' '}{fmt(chosen.pending)} áo chưa về, {fmt(chosen.credits)} áo giả định nhập lại và {fmt(chosen.repeated)} áo từ dòng mua giống nhau đã loại.</p>
    <details><summary>Giả định tính toán và mã kiểm chứng</summary>
      <p>Mức tối thiểu của mỗi cỡ là phần bán lũy kế vượt số có thể dùng lớn nhất đến ngày chốt, thấp nhất bằng 0.
        Hàng về trước lúc bán trong ngày. Giữ một dòng mua khi ngày, mã và các cỡ giống nhau. Hai phép thử cuối giả định hàng về trong ngày,
        lần lượt giữ mọi dòng mua hoặc coi mọi dòng bán âm là hàng trả có thể bán lại.</p>
      <p>Thiếu số dư đầu kỳ, phiếu nhận và các luồng khác. Kết quả không xác nhận thiếu hàng, tốc độ giao hoặc nhu cầu bị mất.</p>
      <p>Đầu vào <code>{data.simulation.inputChecksum}</code></p><p>Kết quả <code>{data.simulation.outputChecksum}</code></p>
    </details>
  </section>;
}

function Journal({ data, index, select }: { data: Frame; index: string; select: (date: string) => void }) {
  const checks = data.timeline.filter(r => r.review);
  return <section className="iv-panel">
    <h2>Đối chiếu mua bán · {data.sku}</h2>
    <p>{data.movements.length} dòng từ {asDate(data.timeline[0].day)} đến ngày chốt {asDate(data.date)}. Chọn ngày để xem lại sổ tại mốc đó.
      Dấu gạch ngang là thiếu số liệu hoặc cần xác minh.</p>
    {checks.map(({ day, review }) => review && <div className="iv-anomaly" key={day}>
      <h3>{asDate(day)} · Cần kiểm tra, chưa phân công</h3>
      <p>{review.explanations.join(' ')} {review.verification}</p>
      <details><summary>Quyết định, cảnh báo và công việc</summary>
        <code>{review.decisionId}<br/>{review.alertId}<br/>{review.workItemId}</code>
      </details>
    </div>)}
    <div className="iv-scroll"><table>
      <thead><tr><th>Ngày</th><th>Ghi mua (áo)</th><th>Bán xác định (áo)</th><th>Dòng gốc</th></tr></thead>
      <tbody>{[...data.timeline].reverse().map(r => <tr key={r.day} data-focus={r.day === data.date}>
        <td><button className="iv-link" disabled={r.day === data.date} onClick={() => select(r.day)}>{asDate(r.day)}</button></td>
        <td>{fmt(r.purchases)}</td><td>{fmt(r.sales)}</td><td>{data.movements.filter(m => m.day === r.day).map(m =>
          <details key={m.reference}><summary>{types[m.kind]} · {fmt(m.quantity)}{m.valueStatus === 'UNVERIFIED' && ' · Cần xác minh'}</summary>
            <p>{m.sizes.map((n,i) => 'Cỡ ' + data.simulation.comparison[0].bySize[i].size + ' (' + n + ')').join(' · ')}</p>
            <p>{m.reference} · Tệp <code>{m.file}</code></p><p>Quan sát <code>{m.checksum}</code></p>
            <p>Trạng thái ngày <code>{r.snapshot}</code></p>
          </details>)}</td>
      </tr>)}</tbody>
    </table></div>
    <details><summary>Nguồn và thời điểm ghi nhận</summary>
      <p>Tạm coi dòng mua, bán có sẵn vào cuối ngày ghi sổ. Múi giờ, ngày giao, độ trễ và độ đầy đủ của nguồn chưa xác minh.
        Mã nguồn APPAREL đại diện cho bản xuất công khai, chưa biết chi nhánh vật lý.</p>
      <p>Chỉ mục <code>{index}</code></p><p>Trạng thái ngày chốt <code>{data.state.checksum}</code></p>
    </details>
  </section>;
}

type Props = { params: Query; navigate: Navigate };

export default function ApparelReplay(props: Props) {
  const { params, navigate } = props;
  const parsed = day.safeParse(params.apDate ?? last);
  if (!parsed.success) return <section className="iv-panel">
    <h2>Ngày chốt trong liên kết không hợp lệ</h2>
    <p>Chọn ngày từ {asDate(first)} đến {asDate(last)} để xem lại sổ mua bán theo cỡ.</p>
    <div className="iv-fields iv-anomaly">
      <ClosingDate day="" first={first} last={last} weekly={false} select={apDate => navigate({ apDate })}/>
    </div>
    <button className="iv-link" onClick={() => navigate({ tab: 'overview', apDate: undefined }, true)}>Về sổ tồn kho</button>
  </section>;
  return <ApparelAtDate {...props} date={parsed.data}/>;
}

function ApparelAtDate({ params, navigate, date }: Props & { date: string }) {
  const page = /^[1-9]\d{0,2}$/.test(params.apPage ?? '') ? Number(params.apPage) : 1;
  const query = params.apQ ?? (params.apPage ? '' : params.apSku) ?? '';
  const list = useMovements('apparel-catalog', { date, page: String(page), q: query }, catalog,
    ({ data }) => data.date === date && data.page === page && data.items.every(row =>
      row.last <= date && row.first <= row.last && row.sku.includes(query)));
  const part = list.data?.data;
  const index = list.data?.index;
  const sku = params.apSku ?? part?.items[0]?.sku;
  const selected = part?.items.find(r => r.sku === sku);
  const frame = useMovements('apparel-replay', { date, sku, index }, replay, result => {
    const d = result.data;
    return result.index === index && d.date === date && d.sku === sku && d.state.productId === sku &&
      d.state.businessDate === date && d.state.knownAt === date && d.simulation.observedSnapshotChecksum === d.state.checksum &&
      d.movements.length === selected?.entries && d.timeline[0].day === selected.first &&
      d.timeline.at(-1)?.day === selected.last && d.movements.every(m => m.day <= date) && d.timeline.every(t => t.day <= date) &&
      d.simulation.comparison.every((r,i) => r.id === Object.keys(names)[i] &&
        r.bySize.every(s => s.bindingDay === null || s.bindingDay <= date));
  }, Boolean(selected && !list.isError));
  const search = (apQ: string) => navigate({ apQ, apSku: undefined, apPage: undefined, apRule: undefined });
  const turn = (n: number) => navigate({ apQ: query, apSku: undefined, apPage: String(n), apRule: undefined });
  const selectDate = (apDate: string) => navigate({ apDate, apSku: sku, apQ: sku ?? query, apPage: undefined });
  const pages = part && Math.ceil(part.total / part.size);
  return <>
    <div className="iv-bar">
      <button className="iv-link" onClick={() => navigate({ tab: 'overview', apSku: undefined, apDate: undefined,
        apPage: undefined, apQ: undefined, apRule: undefined }, true)}><ArrowLeft size={16}/> Về sổ tồn kho</button>
      <Status tone="neutral">Chỉ nghiên cứu phi thương mại</Status>
    </div>
    <section className="iv-panel">
      <div className="iv-bar"><h2><Shirt size={19}/> Mua bán theo cỡ</h2><Status>Chưa rõ tồn</Status></div>
      <p>Ngày ghi mua chưa xác nhận ngày thực nhận. Nguồn chỉ có dòng mua và bán, thiếu số dư kiểm đếm.</p>
      <div className="iv-fields iv-anomaly">
        <ClosingDate key={date} day={date} first={first} last={last} weekly={false} select={selectDate}/>
        <SearchBox key={query} query={query} change={search}/>
        {selected && part && <Filter label="Mã áo đã ẩn danh" value={selected.sku}
          values={Object.fromEntries(part.items.map(v => [v.sku, v.sku + ' · ' + v.entries + ' dòng']))}
          onChange={apSku => navigate({ apQ: query, apSku, apPage: String(page), apRule: undefined })}/>}
      </div>
      <div className="iv-bar">
        <div className="iv-actions">{query && <button className="iv-link" onClick={() => search('')}>Tất cả mã áo</button>}
          {date !== last && <button className="iv-link" onClick={() => selectDate(last)}>Về cuối dữ liệu</button>}</div>
        {part && !!pages && <div className="iv-actions">
          <Button disabled={page === 1} aria-label="Trang mã áo trước" onClick={() => turn(page-1)}><ChevronLeft size={16}/></Button>
          <span className="iv-note" role="status">{fmt(part.total)} mã · Trang {page}/{pages}</span>
          <Button disabled={page >= pages} aria-label="Trang mã áo tiếp" onClick={() => turn(page+1)}><ChevronRight size={16}/></Button>
        </div>}
      </div>
    </section>
    {list.isError ? <ErrorState error={list.error} onRetry={() => void list.refetch()}/> :
      !part ? <Loading label="Đang tải mã áo…"/> : !selected ?
        <Empty title="Chưa có mã áo phù hợp" description="Thử mã khác hoặc chọn ngày chốt muộn hơn."
          action={<Button onClick={() => search('')}>Xem trang đầu</Button>}/> :
      frame.isError ? <ErrorState error={frame.error} onRetry={() => void list.refetch().then(() => frame.refetch())}/> :
      !frame.data ? <Loading label="Đang dựng lại sổ mua bán…"/> : <>
        <Opening data={frame.data.data} rule={params.apRule} navigate={navigate}/>
        <Journal data={frame.data.data} index={frame.data.index} select={selectDate}/>
      </>}
    <footer>Tayyab.1805 · <a href="https://www.kaggle.com/datasets/tayyab1805/mens-formal-coat-store-sales-and-purchases-dataset/versions/2"
      target="_blank" rel="noreferrer">Kaggle v2</a>. SmartStore ẩn mã áo, chỉ giữ ngày, số dòng và lượng theo cỡ.
      Bản dữ liệu chuyển đổi giữ giấy phép <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/"
        target="_blank" rel="noreferrer">CC BY-NC-SA 4.0</a>.</footer>
  </>;
}
