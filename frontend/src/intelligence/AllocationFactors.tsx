import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { allocationExplanation, fetchAllocation, matchAllocationExplanation, type AllocationResult } from './allocationApi';
import { amount, factors, pad, pct } from './format';

function ModelFactors({ frame }: { frame: AllocationResult }) {
  const { store, product, hour, date, fold, modelVersion } = frame.scope;
  const args = new URLSearchParams({ store: String(store), product: String(product), date, hour: String(hour),
    model: modelVersion, protocol: frame.protocolSha256, revision: frame.revision, selector: frame.selectorSha256 }).toString();
  const { data, isError, refetch } = useQuery({
    queryKey: ['allocation', 'explanation', args], staleTime: 60_000, gcTime: 90_000, retry: false,
    queryFn: async ({ signal }) => matchAllocationExplanation(frame,
      await fetchAllocation('allocation-explanation', allocationExplanation, args, signal)),
  });
  if (isError) return <p role="alert">Chưa xác minh được dữ liệu giải thích cho mốc này.{' '}
    <button type="button" className="ri-link" onClick={() => refetch()}>Thử lại</button></p>;
  if (!data) return <p role="status">Đang đọc các yếu tố tại ô {pad(hour)}h…</p>;
  if (data.status === 'NOT_RUN') return <p role="status">Tuần này chưa có bảng giải thích. Chạy{' '}
    <code>npm run retail:allocation -- explain --fold {fold}</code> rồi{' '}
    <button type="button" className="ri-link" onClick={() => refetch()}>tải lại</button>.</p>;
  const x = data.explanation;
  if (!x) return <p>Chỉ giải thích điểm đạt ngưỡng của tuần.</p>;
  const largest = Math.max(...x.terms.map(t => Math.abs(t.contribution))) || 1;
  const has = (feature: string) => x.terms.some(t => t.feature === feature);
  return <div className="al-terms">
    <p>Ba yếu tố có đóng góp lớn nhất đến {pad(hour + 1)}h. Mọi chính sách đều dùng cùng điểm này.</p>
    <ol aria-label="Ba yếu tố chính của điểm rủi ro">{factors(x).map((f, i) => {
      const change = x.terms[i].contribution;
      const width = 50 * Math.abs(change) / largest;
      return <li key={f.label}>
        <div><span>{f.label}</span><b>{f.value}</b></div>
        <div className="al-contribution" data-sign={Math.sign(change)}>
          <span aria-hidden="true"><i style={{ width: width+'%', left: (change >= 0 ? 50 : 50-width)+'%' }}/></span>
          <b>{f.direction} {f.change}</b>
        </div>
      </li>;
    })}</ol>
    <p>Thanh phải làm tăng điểm, thanh trái làm giảm. Đơn vị là log-odds. Các giá trị này không cộng trực tiếp vào phần trăm rủi ro.</p>
    <details>
      <summary>Cách tính và nguồn dữ liệu</summary>
      <p>TreeSHAP · LightGBM · Mốc {x.sourceReference}. Mức nền {amount(x.base)} tương ứng {pct(1/(1+Math.exp(-x.base)))}.
        Cộng ba đóng góp trên và phần còn lại ({amount(x.remaining)}) vào mức nền rồi đổi tổng sang xác suất.</p>
      {has('salesVsUsual') && <p>Mức tham chiếu bằng mức bán trung bình mỗi ô trong 7 ngày trước nhân số ô đã qua kể cả ô này, cộng 0,05.</p>}
      {(has('pairRisk') || has('slotRisk')) && <p>Rủi ro lịch sử dùng các dự báo có nhãn hoàn chỉnh trong 28 ngày trước.
        Tỷ lệ cùng giờ được hiệu chỉnh theo tỷ lệ của SKU tại cửa hàng.</p>}
      <p>Mức bán đã chuẩn hóa. Đóng góp giải thích cách mô hình tính điểm, không xác định nguyên nhân hết hàng.</p>
    </details>
  </div>;
}

export function AllocationFactors({ frame, score, pause }: {
  frame: AllocationResult; score: string; pause: () => void;
}) {
  const [open, setOpen] = useState(false);
  return <details className="al-factors" onToggle={e => {
    if (e.currentTarget.open) pause();
    setOpen(e.currentTarget.open);
  }}>
    <summary>Vì sao mô hình cho điểm {score}?</summary>
    {open && <ModelFactors frame={frame}/>}
  </details>;
}
