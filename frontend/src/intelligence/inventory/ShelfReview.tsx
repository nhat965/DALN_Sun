import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Camera, Crosshair } from 'lucide-react';
import { z } from 'zod';
import { Button, ErrorState, Loading, Status } from '../../ui/primitives';
import { Filter } from './Catalog';
import { CountReview } from './spatial/CountReview';
import { fmt, resource, type Navigate, type Query } from './contract';

const names = { Apple: 'Táo', Carrot: 'Cà rốt', Cucumber: 'Dưa leo', Orange: 'Cam',
  Pepper: 'Ớt chuông', Potato: 'Khoai tây', Tomato: 'Cà chua' };
const cameras = { IntelSense: 'RealSense · Khay trưng bày', Smartphone: 'Điện thoại · Quầy rau quả' };
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.number().int().nonnegative();
const header = z.object({
  version: z.literal('inventory.api.1'), dataset: z.literal('agrishelf'), revision: z.literal('s3vc2552sf.4'),
  evidence: z.literal('PUBLIC_RESEARCH_DATA'), release: z.literal('RESEARCH_ONLY'), index: digest,
  model: z.literal('inventory.shelf.review.1'), binding: z.object({ status: z.literal('UNBOUND'),
    reason: z.literal('NO_SAME_STORE_AUTHORITY'), placements: z.array(z.never()).max(0),
    physicalValidation: z.literal('NOT_EVALUATED') }),
});
const kind = z.object({ source: z.enum(Object.keys(cameras) as (keyof typeof cameras)[]),
  category: z.enum(Object.keys(names) as (keyof typeof names)[]), id: z.string().regex(/^(tray|phone)-[a-z]+$/) });
const catalogSchema = header.extend({ data: z.object({
  cases: z.array(kind.extend({ pairs: count, median: z.number().nonnegative() })).length(14),
  labels: count, validPairs: count, points: count, overlap: count, conflicting: count, uncontested: count,
  license: z.literal('CC-BY-4.0'), excluded: z.object({
    empty: count, malformed: count, outside: count, noFrame: count, repeated: count, ambiguousFrame: count,
  }),
}) }).refine(({ data: d }) => d.validPairs + Object.values(d.excluded).reduce((a,b) => a+b) === d.labels &&
  new Set(d.cases.map(r => r.id)).size === d.cases.length &&
  new Set(d.cases.map(r => r.source+r.category)).size === d.cases.length);
const coord = count.max(127);
const frameSchema = header.extend({ data: kind.extend({
  frame: z.string().max(96), width: z.literal(128), height: z.literal(128), frameOfReference: z.literal('IMAGE_XY'),
  points: z.array(z.tuple([coord, coord])).min(1).max(128), rgb: z.string().length(65536).regex(/^[A-Za-z0-9+/]+$/),
  frameSha256: digest, labelSha256: digest, archiveSha256: digest,
}) });
type Frame = z.infer<typeof frameSchema>['data'];
type Example = z.infer<typeof catalogSchema>['data']['cases'][number];

async function get<T>(suffix: string, schema: z.ZodType<T>, signal: AbortSignal): Promise<T> {
  const r = await fetch(resource+'shelf-'+suffix, { signal });
  if (r.status === 503) throw Error('Chưa có chỉ mục AgriShelf đã xác minh.');
  if (!r.ok) throw Error('Không đọc được dữ liệu. Vui lòng mở lại mục ảnh kệ.');
  const value = schema.safeParse(await r.json());
  if (!value.success) throw Error('Không khớp phiên bản ảnh hoặc nhãn.');
  return value.data;
}

function FrameReview({ photo, record }: { photo: Frame; record: Example }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [show, setShow] = useState(true);
  const [point, setPoint] = useState(0);
  const { rgb, points, category } = photo;
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(128, 128);
    const data = atob(rgb);
    for (let px = 0; px < 128*128; px++) {
      for (let channel = 0; channel < 3; channel++) image.data[px*4+channel] = data.charCodeAt(px*3+channel);
      image.data[px*4+3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  }, [rgb]);
  const [x, y] = points[point];
  return <section className="iv-panel iv-annotation">
    <div className="iv-bar">
      <h2><Crosshair size={18}/> {names[category]} · {points.length} điểm chú thích</h2>
      <label className="iv-check"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)}/> Hiện nhãn</label>
    </div>
    <figure>
      <div className="iv-photo">
        <canvas ref={canvas} role="img" aria-label={'Ảnh '+names[category]+' từ '+cameras[photo.source]} width={128} height={128}/>
        {show && <svg viewBox="0 0 128 128" aria-hidden="true">
          {points.map(([a, b], i) => <circle key={i} cx={a+.5} cy={b+.5} r={1.6} fill="#5ef1e8" stroke="#132235" strokeWidth=".65"/>)}
          <circle cx={x+.5} cy={y+.5} r="3.2" stroke="#132235" strokeWidth="1.8" fill="#fff"/>
          <circle cx={x+.5} cy={y+.5} r="3.2" stroke="#fff" strokeWidth=".9" fill="#2558e6"/>
        </svg>}
      </div>
      <figcaption>{show ? 'Chấm xanh ngọc là tâm do tác giả đánh dấu. Vòng trắng chỉ điểm đang chọn.' :
        'Đang ẩn nhãn. Ảnh công khai đã lược bỏ siêu dữ liệu.'}</figcaption>
    </figure>
    {show && <div><label>Chọn điểm chú thích<input type="range" min={1} max={points.length} value={point+1}
      aria-valuetext={'Điểm '+(point+1)+', x '+x+', y '+y} onChange={e => setPoint(+e.target.value-1)}/></label>
      <span aria-live="polite">Điểm {point+1}/{points.length} · x = {x} · y = {y} pixel</span>
    </div>}
    <p>Cùng thiết bị và nhóm hàng có {fmt(record.pairs)} cặp ảnh và nhãn đạt kiểm tra cấu trúc.
      Trung vị {fmt(record.median)} điểm mỗi ảnh.</p>
    <details><summary>Hệ tọa độ và nguồn ảnh</summary>
      <p>Khung {photo.frame}, 128 × 128 pixel, phóng lớn để xem. Gốc ở góc trên bên trái.
        Trục x sang phải, trục y xuống dưới. Không quy đổi ra mét.</p>
      <p>SHA-256 ảnh gốc <code>{photo.frameSha256}</code></p>
      <p>SHA-256 tệp nhãn <code>{photo.labelSha256}</code></p>
    </details>
  </section>;
}

function ReviewedSample({ record, index, reload }: { record: Example; index: string; reload: () => void }) {
  const frame = useQuery({ queryKey: ['inventory-agri-image', index, record.id], retry: false, gcTime: 30_000,
    queryFn: async ({ signal }) => {
      const result = await get('annotation.json?dataset=agrishelf&sample='+record.id+'&index='+index, frameSchema, signal);
      if (result.index !== index || result.data.id !== record.id || result.data.category !== record.category ||
        result.data.source !== record.source) throw Error('Ảnh trả về không khớp lựa chọn.');
      return result.data;
    } });
  if (frame.isError) return <ErrorState error={frame.error} onRetry={() => { reload(); void frame.refetch(); }}/>;
  return frame.data ? <FrameReview photo={frame.data} record={record}/> : <Loading label="Đang đọc ảnh đã duyệt…"/>;
}

export default function ShelfReview({ params, navigate }: { params: Query; navigate: Navigate }) {
  const catalog = useQuery({ queryKey: ['inventory-agri'], retry: false,
    queryFn: ({ signal }) => get('catalog.json?dataset=agrishelf', catalogSchema, signal) });
  const data = catalog.data?.data;
  const record = data?.cases.find(r => r.id === params.photo) ?? data?.cases[0];
  const select = (device: string, category: string) => {
    const row = data?.cases.find(r => r.source === device && r.category === category);
    if (row) navigate({ photo: row.id });
  };
  return <>
    <div className="iv-bar"><div><h2><Camera size={20}/> Ảnh kệ AgriShelf</h2>
      <p>Ảnh thật từ nghiên cứu công khai · Không gắn với cửa hàng đang xem.</p></div>
      <div className="iv-bar">
        <Button onClick={() => navigate({ tab:'shopmap',photo:undefined },true)}>ShopMap · Site03</Button>
        <Button onClick={() => navigate({ tab:'twin',photo:undefined },true)}>Bản sao số R12</Button>
        <Button onClick={() => navigate({ tab: 'spatial', photo: undefined }, true)}>Trở về bản đồ</Button>
      </div>
    </div>
    {catalog.isError ? <div className="iv-panel">
      <ErrorState error={catalog.error} onRetry={() => void catalog.refetch()}/>
      <p>Đây là nguồn tùy chọn. Để chuẩn bị, cài thư viện trong <code>requirements/inventory-shelf.lock.txt</code>,
        chạy <code>npm run retail:inventory:shelf -- prepare</code> (tải 1,46 GB) rồi
        <code> npm run retail:inventory:shelf -- build</code>. Mở trang này không tự tải ảnh từ Internet.</p>
    </div> : !data || !record ? <Loading label="Đang kiểm tra bộ ảnh…"/> :
      <div className="iv-photo-grid">
        <section className="iv-panel">
          <div className="iv-bar"><h2>Chọn ảnh</h2><Status tone="neutral">Chưa gắn vị trí</Status></div>
          <div className="iv-photo-filters">
            <Filter label="Nhóm hàng" value={record.category} values={names} onChange={v => select(record.source, v)}/>
            <Filter label="Thiết bị" value={record.source} values={cameras} onChange={v => select(v, record.category)}/>
          </div>
          <p>Mỗi lựa chọn mở một ảnh đã duyệt. Các điểm chỉ xác định vị trí trong ảnh.
            Thiếu mã cửa hàng, sơ đồ kệ, thời điểm kiểm đếm và liên kết đến SKU.</p>
          <div className="iv-alignment iv-warn">Không suy ra số tồn, kệ trống hoặc nhu cầu nhập hàng từ các điểm này.</div>
          <h3>Chất lượng nhãn của cả bộ ảnh</h3>
          <div className="iv-pair"><span>Ghép được và hợp lệ</span><b>{fmt(data.validPairs)} / {fmt(data.labels)} tệp</b></div>
          <div className="iv-pair"><span>Tổng điểm hợp lệ</span><b>{fmt(data.points)}</b></div>
          <div className="iv-pair"><span>Ảnh khác nhau, không xung đột</span><b>{fmt(data.uncontested)}</b></div>
          <details><summary>Vì sao phải loại {fmt(data.labels-data.validPairs)} tệp?</summary>
            <p>Không xác định duy nhất một ảnh cho {data.excluded.noFrame + data.excluded.ambiguousFrame} tệp.
              Có {data.excluded.repeated} tệp lặp điểm, {data.excluded.outside} tệp có điểm ngoài khung,
              {data.excluded.empty + data.excluded.malformed} tệp trống hoặc sai định dạng.</p>
            <p>Trong tập hợp lệ về cấu trúc, {data.conflicting} ảnh có các bản nhãn khác nhau và
              {fmt(data.overlap)} cặp dùng ảnh trùng từng pixel với tập không nhãn.
              Hai tập chưa đủ độc lập để đo độ chính xác.</p>
          </details>
          <CountReview sample={record.id} index={catalog.data!.index} device={record.source}/>
        </section>
        <ReviewedSample key={catalog.data!.index + record.id} record={record} index={catalog.data!.index}
          reload={() => void catalog.refetch()}/>
      </div>}
    <footer>Tala Jano, Mohamed Kharbeche, Ridha Hamila ·
      <a href="https://doi.org/10.17632/s3vc2552sf.4" target="_blank" rel="noreferrer"> AgriShelf v4</a> ·
      <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer"> CC BY 4.0</a>.
      SmartStore kiểm tra tệp, hiển thị lại điểm và điều chỉnh kích thước ảnh.</footer>
  </>;
}
