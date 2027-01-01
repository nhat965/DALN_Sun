import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { ArrowLeft, ChevronLeft, ChevronRight, Timer } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../ui/primitives';
import { Filter } from './Catalog';
import { asDate, fmt, queryString, resource, type Navigate, type Query } from './contract';

const timestamp = z.iso.datetime({ precision: 0 });
const checksum = z.string().regex(/^[0-9a-f]{64}$/);
const integer = z.number().int().nonnegative();
const pair = z.object({ store: z.string().regex(/^R[0-9]{3}$/), sku: z.string().regex(/^[A-Z0-9]{5,12}\/[A-Z]$/),
  country: z.enum(['cn', 'jp', 'gb', 'us']), zone: z.string() });
const envelope = z.object({ version: z.literal('inventory.api.1'), dataset: z.literal('restockcheck'),
  evidence: z.literal('PUBLIC_RESEARCH_DATA'), release: z.literal('RESEARCH_ONLY'), revision: z.literal('24523167'),
  model: z.literal('inventory.pickup.1'), precision: z.literal('SECOND'), index: checksum });
const catalog = envelope.extend({ data: z.object({ pairs: z.array(pair).min(1).max(200), first: timestamp, snapshot: timestamp }) });
const replay = envelope.extend({ data: z.object({
  mode: z.enum(['AS_OF', 'POST_REVIEW']), pair, asOf: timestamp, boundary: z.boolean(), availabilityBasis: z.literal('ASSUMED_EVENT_TIME'),
  observations: z.array(z.object({ eventTime: timestamp, quantity: z.union([z.literal(1), z.literal(0)]),
    quantityUnit: z.literal('flag'), checksum, sourceRecordReference: z.string(), availableAt: timestamp })).max(16),
  state: z.object({ lastSignal: z.enum(['PICKUP_OPENED', 'PICKUP_CLOSED', 'HOLD_FOR_REVIEW']),
    knownAt: timestamp, eventTime: timestamp, ageSeconds: integer, checksum,
    inventoryStatus: z.literal('UNKNOWN_INVENTORY'), onHand: z.null(), knownSales: z.null(), shelfAvailable: z.null() }).nullable(),
  decision: z.object({ recommendation: z.string(), state: z.enum(['DIAGNOSTIC', 'HOLD_FOR_REVIEW']) }).nullable(),
  workItem: z.object({ status: z.literal('OPEN'), ownerGroup: z.null(), workItemId: z.string() }).nullable(),
  review: z.object({ closed: timestamp.nullable(), seconds: integer.nullable(), rightCensored: z.boolean(),
    allClosed: integer, allOpen: integer, monitored: integer, withEvents: integer, sampling: z.array(z.object({
      seconds: integer.positive(), observedWindows: integer, alignedHits: integer, expectedShare: z.number().min(0).max(1),
    })).max(10) }).optional(),
}) });

function useChannel<T>(route: string, args: Query, shape: z.ZodType<T>, enabled = true) {
  const uri = resource + route + '.json?' + queryString({ dataset: 'restockcheck', ...args });
  return useQuery({ queryKey: ['inventory-channel', uri], enabled, retry: false, staleTime: 0, gcTime: 30000,
    queryFn: async ({ signal }) => {
      const r = await fetch(uri, { signal });
      if (!r.ok) throw new Error(r.status === 503 ? 'Thiếu chỉ mục nhận tại cửa hàng. Chạy npm run retail:inventory:build.' :
        'Cần chọn lại cửa hàng, mã hàng hoặc mốc thời gian.');
      const body = await r.json();
      const parsed = shape.safeParse(body);
      const d = body.data;
      if (!parsed.success || (args.index && body.index !== args.index) ||
          (route === 'pickup-replay' && (d.pair.store !== args.store || d.pair.sku !== args.sku ||
          (args.at && !args.move && d.asOf !== args.at) ||
          (d.mode === 'POST_REVIEW') !== (args.review === '1') || Boolean(d.review) !== (args.review === '1') ||
          d.observations.some((o: { eventTime: string }) => o.eventTime > d.asOf) ||
          (d.state && (d.state.knownAt !== d.asOf || d.state.eventTime > d.asOf))))) {
        throw new Error('Phản hồi không khớp phiên bản nguồn hoặc thời điểm chọn.');
      }
      return parsed.data;
    } });
}

const time = (iso: string) => asDate(iso.slice(0, 10)) + ' · ' + iso.slice(11, 19);
const closed = 'Ngừng nhận';
const available = 'Mở nhận';
function Cadence({ data }: { data: NonNullable<z.infer<typeof replay>['data']['review']> }) {
  const [seconds, setSeconds] = useState('300');
  const row = data.sampling.find(v => String(v.seconds) === seconds);
  return <section className="iv-panel iv-warning">
    <h2>Hậu kiểm · Kết thúc cửa sổ nhận hàng</h2>
    <p>{data.closed ? time(data.closed) + ' UTC · Độ dài ' + fmt(data.seconds) + ' giây.' :
      data.rightCensored ? 'Chưa có thời điểm kết thúc khi nguồn đóng bản xuất.' : 'Chưa thấy lần mở nào ở mốc này.'}</p>
    <div className="iv-duo iv-anomaly">
      <div>
        <h3>Mô phỏng nhịp cập nhật trên toàn nguồn</h3>
        <p>{fmt(data.allClosed)} cửa sổ đã đóng tại {data.withEvents} cửa hàng có sự kiện trong {data.monitored} cửa hàng theo dõi.
          Loại {data.allOpen} cửa sổ chưa có mốc kết thúc.</p>
        {row && <p role="status">Với nhịp {row.seconds} giây, dự kiến phát hiện <strong>{fmt(row.expectedShare * 100, 1)}%</strong>
          {' '}cửa sổ nếu thời điểm bắt đầu lấy mẫu phân bố đều.
          Nếu bắt đầu đúng mốc UTC, thấy {fmt(row.alignedHits)}/{fmt(row.observedWindows)} cửa sổ.</p>}
      </div>
      <Filter label="Cập nhật mỗi" value={seconds} onChange={setSeconds}
        values={Object.fromEntries(data.sampling.map(r => [r.seconds, r.seconds < 60 ? r.seconds + ' giây' : r.seconds / 60 + ' phút']))}/>
    </div>
    <details><summary>Cách tính và giới hạn</summary>
      <p>Mỗi cửa sổ tính từ lúc mở đến ngay trước khi đóng. Xác suất bắt gặp bằng độ dài cửa sổ chia chu kỳ, tối đa bằng 1.
        Lấy trung bình trên các cửa sổ đã xuất. Mốc UTC cố định tính từ 00 giờ. Nguồn gốc cũng quan sát theo chu kỳ nên có thể bỏ lỡ sự kiện ngắn.</p>
      <div className="iv-scroll"><table><thead><tr><th>Chu kỳ (giây)</th><th>Tỷ lệ dự kiến</th><th>Bắt gặp theo mốc UTC</th></tr></thead>
        <tbody>{data.sampling.map(row => <tr key={row.seconds}><td>{row.seconds}</td><td>{fmt(row.expectedShare * 100, 1)}%</td>
          <td>{row.alignedHits} / {row.observedWindows}</td></tr>)}</tbody></table></div>
    </details>
  </section>;
}

export default function PickupReplay({ params, navigate }: { params: Query; navigate: Navigate }) {
  const source = useChannel('pickup-catalog', {}, catalog);
  const choices = source.data?.data;
  const store = params.rcStore ?? choices?.pairs[0]?.store;
  const items = choices?.pairs.filter(p => p.store === store) ?? [];
  const sku = params.rcSku ?? items[0]?.sku;
  const valid = !!choices && items.some(p => p.sku === sku) &&
    (params.rcAt === undefined || (timestamp.safeParse(params.rcAt).success &&
      params.rcAt >= choices.first && params.rcAt <= choices.snapshot)) &&
    (params.rcReview === undefined || ['0', '1'].includes(params.rcReview)) &&
    (params.rcStep === undefined || (params.rcAt !== undefined && params.rcReview !== '1' &&
      ['next', 'previous'].includes(params.rcStep)));
  const frame = useChannel('pickup-replay', { store, sku, at: params.rcAt, move: params.rcStep,
    review: params.rcReview, index: source.data?.index }, replay, valid);
  const data = frame.data?.data;
  const reset = { rcAt: undefined, rcReview: undefined, rcStep: undefined };
  const move = (rcStep: string) => navigate({ ...reset, rcAt: data?.asOf, rcStep });
  const back = () => navigate({ tab: 'overview', ...reset, rcStore: undefined, rcSku: undefined }, true);
  const last = data?.state;
  const status = !last ? 'Chưa thấy tín hiệu' : last.lastSignal === 'PICKUP_OPENED' ? available :
    last.lastSignal === 'PICKUP_CLOSED' ? closed : 'Chờ xác minh';
  return <>
    <div className="iv-bar"><button className="iv-link" onClick={back}><ArrowLeft size={16}/> Về sổ tồn kho</button>
      <Status tone="neutral">RestockCheck · Dữ liệu lịch sử</Status></div>
    <section className="iv-panel">
      <h2><Timer size={19}/> Nhận hàng tại cửa hàng</h2>
      <p>Theo dõi tín hiệu mở và ngừng nhận theo giây. Không có số lượng tồn, doanh số, phiếu nhập hoặc bằng chứng tại kệ.</p>
      {source.isError ? <ErrorState error={source.error} onRetry={() => void source.refetch()}/> : choices && !valid ?
        <div role="alert">
          <p>Điểm nhận, mã hàng hoặc thời điểm trong liên kết không thuộc danh mục này.</p>
          <Button onClick={() => navigate({ ...reset, rcStore: undefined, rcSku: undefined })}>Chọn lại điểm nhận</Button>
        </div> : choices ?
        <div className="iv-fields iv-anomaly">
          <Filter label="Điểm nhận" value={store} values={Object.fromEntries(choices.pairs.map(p => [p.store, p.store + ' · ' + p.country.toUpperCase()]))}
            onChange={rcStore => navigate({ ...reset, rcStore, rcSku: undefined })}/>
          <Filter label="Cấu hình sản phẩm" value={sku} values={Object.fromEntries(items.map(p => [p.sku, p.sku]))}
            onChange={rcSku => navigate({ ...reset, rcSku })}/>
          <label>Mốc phát lại (UTC)<input type="datetime-local" value={data?.asOf.slice(0, 19) ?? ''}
            min={choices.first.slice(0, 19)} max={choices.snapshot.slice(0, 19)} step={1} onChange={event => {
              if (event.target.value && event.target.validity.valid) navigate({ ...reset,
                rcAt: new Date(event.target.value + 'Z').toISOString().replace('.000Z', 'Z') });
            }}/></label>
        </div> : <Loading label="Đang mở danh mục tín hiệu…"/>}
    </section>
    {!valid ? null : frame.isError ? <ErrorState error={frame.error} onRetry={() => void frame.refetch()}/> :
      !data ? source.data && <Loading label="Đang xác minh thời điểm…"/> : <>
        <section className="iv-panel">
          <div className="iv-bar"><h2>{data.pair.store} · {data.pair.sku}</h2><b>{time(data.asOf)} UTC</b></div>
          <div className="iv-replay">
            <Button onClick={() => move('previous')}><ChevronLeft size={16}/> Tín hiệu trước</Button>
            <Button onClick={() => move('next')}>Tín hiệu tiếp <ChevronRight size={16}/></Button>
            <label className="iv-check"><input type="checkbox" checked={!!data.review} onChange={e =>
              navigate({ ...reset, rcAt: data.asOf, rcReview: e.target.checked ? '1' : undefined })}/>Hậu kiểm cửa sổ và nhịp cập nhật</label>
          </div>
          {data.boundary && <p role="status">Đã hết tín hiệu theo hướng này trong bản xuất.</p>}
          <div className="iv-pair"><span>Tín hiệu gần nhất</span><b>{status}</b></div>
          <p>{last ? 'Ghi nhận cách đây ' + fmt(last.ageSeconds) + ' giây. ' : ''}Không kéo dài một tín hiệu thành cam kết còn hàng.</p>
          {data.decision && <div className="iv-warning"><strong>Việc kiểm tra · Chưa phân công</strong><p>{data.decision.recommendation}</p></div>}
          <details><summary>Thời gian và nguồn bằng chứng</summary>
            <p>Đồng hồ phát lại dùng UTC, múi giờ cửa hàng {data.pair.zone}. Tạm giả định biết tín hiệu khi nguồn ghi nhận.
              Chưa xác minh độ trễ công bố và thời điểm đồng bộ thực tế. Tín hiệu chỉ phục vụ chẩn đoán.</p>
            <p>Chỉ mục <code>{frame.data?.index}</code></p>
            {last && <p>Trạng thái <code>{last.checksum}</code></p>}
            {data.workItem && <p>Công việc <code>{data.workItem.workItemId}</code></p>}
          </details>
        </section>
        {data.review && <Cadence data={data.review}/>}
        <section className="iv-panel">
          <h2>Tối đa 16 tín hiệu gần nhất</h2>
          {!data.observations.length ? <p>Chưa ghi nhận tín hiệu ở thời điểm này.</p> :
            <div className="iv-scroll"><table><thead><tr><th>Thời điểm (UTC)</th><th>Kênh nhận hàng</th><th>Dòng nguồn</th></tr></thead>
              <tbody>{[...data.observations].reverse().map(row => <tr key={row.checksum}><td>{time(row.eventTime)}</td>
                <td>{row.quantity ? available : closed}</td><td>{row.sourceRecordReference}</td></tr>)}</tbody></table></div>}
        </section>
      </>}
    <footer>RestockCheck Open Telemetry Project · <a href="https://zenodo.org/records/24523167" target="_blank" rel="noreferrer">Bản 1.0.0</a> ·
      {' '}<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>.
      SmartStore tách tín hiệu và mô phỏng nhịp cập nhật. Nguồn độc lập với các bộ dữ liệu bán lẻ và chính sách P0–P5.</footer>
  </>;
}
