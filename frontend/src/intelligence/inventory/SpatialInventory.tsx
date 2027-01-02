import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { Box, MapPinned } from 'lucide-react';
import { StoreScene, type Selection as MapSelection } from '../../scene/StoreScene';
import type { ShelfMarkers } from '../../scene/spatialModel';
import { zonePalette, visualPalette } from '../../visual/palette';
import { contextSchema, geometrySchema } from '../../types';
import { sameStoreScope } from '../../api';
import { Button, ErrorState, Loading, Status } from '../../ui/primitives';
import { resource, useInventory, actionLabels, asDate, type Navigate, type Selection } from './contract';
import { Filter } from './Catalog';

const id = z.string().min(1);
const number = z.number().finite();
const unbound = z.object({ version: z.literal('inventory.binding.1'), status: z.literal('UNBOUND'),
  storeId: id, productId: id, businessDate: z.iso.date(), reason: z.literal('NO_SAME_STORE_AUTHORITY'),
  placements: z.array(z.never()).max(0) });
const placement = z.object({ zoneId: id, shelfId: id, floorId: id, compartmentId: id, geometryVersion: id,
  productId: id, storeId: id, shelfAvailable: z.boolean().nullable(), shelfOnHand: z.null(), conflict: z.boolean(),
  authorizationStatus: z.literal('AUTHORIZED_SIMULATION'), evidenceStatus: z.literal('SYNTHETIC_GEOMETRY') });
const example = z.object({
  version: z.literal('inventory.api.1'), evidence: z.literal('SYNTHETIC_GEOMETRY'), mode: z.literal('SIMULATION'),
  release: z.literal('SIMULATION_ONLY'), physicalValidation: z.literal('NOT_EVALUATED'), inspect: z.boolean(),
  context: contextSchema, geometry: geometrySchema, products: z.array(z.object({
    sku: id, name: id, zoneId: id, onHand: number, openingUnits: number, receivedUnits: number, sold: number,
    timeline: z.array(z.object({ seconds: number, sold: number })), signal: id.nullable(), snapshotId: id,
    binding: z.object({ version: z.literal('inventory.binding.1'), mappingVersion: id, status: z.literal('BOUND_SYNTHETIC'),
      placements: z.array(placement).min(1), snapshotId: id, bindingId: id }),
    decision: z.object({ action: id, recommendation: id, state: id }).nullable(),
    alert: z.object({ lifecycle: z.literal('OPEN'), simulationOnly: z.literal(true) }).nullable(),
    workItem: z.object({ workItemId: id, status: z.literal('OPEN'), ownerGroup: z.null() }).nullable(),
    scenario: z.object({ status: z.literal('SIMULATION_ONLY'), checksum: id,
      config: z.object({ days: number, quantity: number, dailyDemand: number }),
      runs: z.array(z.object({ id, lead: number, endingStock: number, unmet: number })) }),
  })).min(1),
}).refine(({ context, geometry, products }) => sameStoreScope(context.scope, geometry.scope) &&
  context.scope.storeId === 'r12-synthetic-store' && products.every(p => p.snapshotId === p.binding.snapshotId &&
    p.binding.placements.every(r => r.storeId === context.scope.storeId && r.floorId === context.scope.floorId &&
      r.geometryVersion === context.scope.layoutVersion && r.productId === p.sku && r.zoneId === p.zoneId &&
      geometry.furnishings.some(f => f.id === r.shelfId && f.zoneId === r.zoneId))));
type Data = z.infer<typeof example>;
const empty = { symbol: '!', label: 'Tín hiệu trống', color: visualPalette.critical } as const;
const unknown = { symbol: '?', label: 'Chưa rõ tình trạng kệ', color: visualPalette.baseline } as const;
const layers = { coverage: false, routes: false, people: false, heat: false };

function ProductCard({ product: p, shelf }: { product: Data['products'][number]; shelf: string }) {
  const item = p.binding.placements.find(r => r.shelfId === shelf);
  if (!item) return null;
  const { config, runs } = p.scenario;
  return <article className="iv-panel iv-shelf-card">
    <div className="iv-bar"><h2>{p.name}</h2>
      <Status tone={p.alert ? 'warning' : 'neutral'}>{p.alert ? 'Cần kiểm tra' : 'Chưa có cảnh báo'}</Status>
    </div>
    <p>{p.sku} · Ngăn trưng bày</p>
    <div className="iv-pair"><span>Tồn cả cửa hàng</span><b>{p.onHand} đơn vị</b></div>
    <div className="iv-pair"><span>Tại kệ</span><b>{item.shelfAvailable === null ? 'Chưa rõ' :
      item.shelfAvailable ? 'Có hàng' : item.conflict ? 'Giả định trống' : 'Tín hiệu trống'}</b></div>
    {p.decision && <div className="iv-anomaly">
      <b>{actionLabels[p.decision.action]}</b>
      <p>{p.decision.recommendation}</p>
      <p>{p.decision.state === 'HOLD_FOR_REVIEW' ? 'Chờ xác minh' : 'Đề nghị kiểm đếm'} · Chưa giao việc</p>
    </div>}
    <details><summary>Lịch sử và chứng từ mô phỏng</summary>
      <p>Đầu phiên {p.openingUnits} · Nhận {p.receivedUnits} · Đã bán {p.sold} · Cuối phiên {p.onHand}.</p>
      <p>{p.timeline.map(t => 'Giây ' + t.seconds + ' bán ' + t.sold).join(' · ')}</p>
      <p>Phiên chỉ có tổng lượng nhận, chưa rõ thời điểm nhập.</p>
      <p>Phiên bản <code>{p.binding.mappingVersion}</code> · <code>{p.binding.bindingId}</code></p>
      {p.signal && <p>Tín hiệu tổng hợp <code>{p.signal}</code></p>}
      {p.workItem && <p>Mã việc <code>{p.workItem.workItemId}</code></p>}
    </details>
    <details><summary>So sánh thời gian giao</summary>
      <p>Giả định đặt một lần {config.quantity} đơn vị, nhu cầu {config.dailyDemand} đơn vị/ngày trong {config.days} ngày.
        Tồn khởi điểm {p.onHand}.</p>
      {runs.map(r => <div key={r.id} className="iv-pair"><span>Giao sau {r.lead} ngày</span>
        <b>Còn {r.endingStock} · Thiếu {r.unmet}</b></div>)}
      <p>Đây là kịch bản riêng theo ngày. Tốc độ bán trong phiên 240 giây không dùng làm dự báo.</p>
    </details>
  </article>;
}

export function Exercise({ navigate }: { navigate: Navigate }) {
  const [inspect, setInspect] = useState(false);
  const [view, setView] = useState<'2d' | '3d'>('2d');
  const [selected, select] = useState<MapSelection | null>({ kind: 'fixture', id: 'specialty-shelf', source: 'synthetic' });
  const request = useQuery({ queryKey: ['inventory-exercise'], retry: false, staleTime: 60_000,
    queryFn: ({ signal }) => Promise.all([false, true].map(async inspect => {
      const r = await fetch(resource + 'spatial-exercise.json?inspect=' + Number(inspect), { signal });
      const value = example.safeParse(await r.json());
      if (!r.ok || !value.success || value.data.inspect !== inspect) throw Error('Chưa xác minh được phạm vi cửa hàng tổng hợp.');
      return value.data;
    })) });
  const data = request.data?.[Number(inspect)];
  const shelfMarkers = useMemo(() => {
    const markers: ShelfMarkers = {};
    for (const p of data?.products ?? []) for (const r of p.binding.placements) {
      if (r.shelfAvailable === false) markers[r.shelfId] = empty;
      else if (!markers[r.shelfId]) markers[r.shelfId] = unknown;
    }
    return markers;
  }, [data]);
  if (request.isError) return <ErrorState error={request.error} onRetry={() => void request.refetch()}/>;
  if (!data) return <Loading label="Đang kiểm tra phiên bản hình học…"/>;
  const { context, geometry, products } = data;
  const shelfList = geometry.furnishings.filter(r => r.kind === 'shelf' || r.kind === 'display');
  const focus = shelfList.find(r => r.id === selected?.id);
  const zone = selected?.kind === 'zone' ? selected.id : focus?.zoneId;
  const chosen = shelfList.filter(s => focus ? s.id === focus.id : zone ? zone === s.zoneId : !selected);
  return <>
    <div className="iv-bar"><div><h2><Box size={19}/> Cửa hàng tổng hợp R12</h2>
      <p>Phiên 240 giây · Dữ liệu và hình học tổng hợp · Tách riêng với các nguồn công khai.</p></div>
      <Button onClick={() => navigate({ tab: 'spatial' }, true)}>Trở về dữ liệu công khai</Button>
    </div>
    <div className="iv-duo">
      <section className="iv-panel iv-map">
        <div className="iv-bar">
          <Filter label="Khu vực" empty="Tất cả" value={zone} values={Object.fromEntries(context.layout.zones.map(z => [z.id, z.label]))}
            onChange={id => select(id ? { kind: 'zone', id, source: 'synthetic' } : null)}/>
          <Filter label="Kệ" empty="Chọn kệ" value={focus?.id} values={Object.fromEntries(shelfList.map(f => [f.id, f.label]))}
            onChange={id => select(id ? { kind: 'fixture', id, source: 'synthetic' } : null)}/>
          <div className="view-toggle" role="group" aria-label="Góc nhìn">
            {(['2d', '3d'] as const).map(k => <button key={k} aria-pressed={view === k} onClick={() => setView(k)}>{k.toUpperCase()}</button>)}
          </div>
        </div>
        <StoreScene shelfMarkers={shelfMarkers} context={context} geometry={geometry} view={view} selected={selected} onSelect={select} layers={layers} compact/>
        <div className="iv-key">
          {context.layout.zones.map(z => <span key={z.id}><i style={{ background: zonePalette[z.id] }}/>{z.label}</span>)}
          <span><i style={{ background: visualPalette.camera }}/>Camera mô phỏng</span>
        </div>
        <div className="iv-key">{[empty, unknown].map(m => <span key={m.symbol}>
          <b className="iv-sign" style={{ background: m.color }}>{m.symbol}</b>{m.label}</span>)}</div>
        <p>Màu nền phân biệt khu vực. Chọn ký hiệu trên kệ để xem sản phẩm. Biểu tượng cho biết tình trạng quan sát, chưa có số lượng tại kệ.</p>
        <label className="iv-check"><input type="checkbox" checked={inspect} onChange={e => {
          setInspect(e.target.checked); select({ kind: 'fixture', id: 'essentials-shelf', source: 'synthetic' });
        }}/> Giả định kiểm tra thấy kệ gạo trống</label>
      </section>
      <aside aria-live="polite" className="iv-shelves">
        {chosen.length === 0 && <div className="iv-panel"><h2>{selected?.kind === 'camera' ? 'Camera tổng hợp' : 'Chưa gắn sản phẩm'}</h2>
          <p>{selected?.kind === 'camera' ? 'Chọn một kệ để xem tín hiệu mô phỏng theo vị trí.' : 'Vị trí này chưa có thông tin về hàng hóa.'}</p>
        </div>}
        {chosen.map(s => <div key={s.id}><h3>{s.label}</h3>
          {products.filter(p => p.binding.placements.some(r => r.shelfId === s.id)).map(p =>
            <ProductCard product={p} shelf={s.id} key={p.sku}/>)}</div>)}
      </aside>
    </div>
  </>;
}

export default function SpatialInventory({ selection, navigate }: { selection: Selection; navigate: Navigate }) {
  const query = useInventory('spatial-binding', selection, unbound, Boolean(selection.sku));
  return <section className="iv-panel">
    <h2><MapPinned size={19}/> Bản đồ và vị trí hàng hóa</h2>
    {selection.sku ? query.isError ? <ErrorState error={query.error} onRetry={() => void query.refetch()}/> : !query.data ?
      <Loading label="Đang đối chiếu vị trí…"/> :
      <p>{query.data.storeId} · {query.data.productId} · {asDate(query.data.businessDate)} · <b>Chưa gắn vị trí</b></p> :
      <p>Cửa hàng {selection.store} chưa có sơ đồ cùng nguồn được phê duyệt.</p>}
    <p>Chưa có bằng chứng xác định kệ, ngăn và thời gian trưng bày. Số tồn cấp cửa hàng không thể chia cho các kệ.</p>
    <div className="iv-bar iv-map-actions">
      <Button onClick={() => navigate({ tab: 'products' }, true)}>Chọn sản phẩm</Button>
      <Button onClick={() => navigate({ tab: 'shelf' }, true)}>Xem ảnh kệ công khai</Button>
      <Button onClick={() => navigate({tab:'shopmap'},true)}>ShopMap · Site03</Button>
      <Button onClick={() => navigate({ tab: 'exercise' }, true)}>Xem cửa hàng tổng hợp 2D/3D</Button>
      <Button variant="primary" onClick={() => navigate({tab:'twin'},true)}>Mở bản sao số cửa hàng</Button>
    </div>
  </section>;
}
