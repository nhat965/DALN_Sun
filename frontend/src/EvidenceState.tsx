import { ArrowRight, CircleCheck, TriangleAlert } from 'lucide-react';
import type { EvidenceState } from './evidence-state';
import { Button, Section, Status, number } from './ui/primitives';
import { initialResearch, makeWorkspaceUrl } from './workspaceContext';

type Props = {
  data?: EvidenceState;
  loading: boolean;
  unavailableReason?: string;
  product?: string;
  shelf?: string;
  onRetry: () => void;
};

const freshness = { FRESH: 'Còn hạn', STALE: 'Đã cũ', MISSING: 'Thiếu nguồn', UNKNOWN: 'Chưa rõ' };
const stock = { IN_STOCK: 'Còn hàng', LOW_STOCK: 'Sắp hết', OUT_OF_STOCK: 'Hết hàng' };

type Projection = Extract<EvidenceState['simulatedState'], { status: 'SIMULATION_ONLY' }>;

function ComparisonAction({ scope: { start, end }, zone, simulation: { sku, candidate } }: {
  scope: EvidenceState['scope']; zone: string; simulation: Projection;
}) {
  // Native GET replaces the previous query. Only the verified workspace
  // parameters are submitted, even from a saved layout or a different ETA.
  const url = makeWorkspaceUrl(new URL(import.meta.url), {
    mode: 'SIMULATION', route: 'what-if-inventory', bin: 'all', research: initialResearch,
    analytics: { start, end, zone, sku, layout: 'fixture' },
    selected: { kind: 'sku', id: sku, source: 'synthetic' },
    decisions: { inventory: {
      sku, layout: 'fixture', objective: 'stockout', etaDays: String(candidate.etaDays),
      dailyDemand: String(candidate.dailyDemand), orderQuantity: String(candidate.orderQuantity),
    } },
  });
  return <form method="get" action={url.hash}>
    {Array.from(url.searchParams, ([name, value]) => <input key={name} type="hidden" name={name} value={value}/>)}
    <Button variant="primary" type="submit">Thử lịch nhập<ArrowRight size={16} aria-hidden/></Button>
  </form>;
}

function Comparison({ simulation }: { simulation: Projection }) {
  const { baseline, candidate, horizonDays, cutoffDate } = simulation;
  return <table className="shelf-comparison">
    <caption>Dự báo mô phỏng trong {number(horizonDays)} ngày từ {cutoffDate.split('-').reverse().join('/')}</caption>
    <thead><tr><th scope="col">Chỉ số</th><th scope="col">Lịch gốc</th><th scope="col">Lịch thử</th></tr></thead>
    <tbody>
      <tr><th scope="row">Nhận sau (ngày)</th><td>{number(baseline.etaDays)}</td><td>{number(candidate.etaDays)}</td></tr>
      <tr><th scope="row">Ngày hết hàng</th><td>{number(baseline.stockoutDays)}</td><td>{number(candidate.stockoutDays)}</td></tr>
      <tr><th scope="row">Số lượng đặt</th><td>{number(baseline.orderedUnits)}</td><td>{number(candidate.orderedUnits)}</td></tr>
      <tr><th scope="row">Tồn cuối kỳ</th><td>{number(baseline.endingStock)}</td><td>{number(candidate.endingStock)}</td></tr>
      <tr><th scope="row">Chờ nhận cuối kỳ</th><td>{number(baseline.endingPendingUnits)}</td><td>{number(candidate.endingPendingUnits)}</td></tr>
    </tbody>
  </table>;
}

function EvidenceDetails({ data }: { data: EvidenceState }) {
  const { snapshot, decision, alert, workItem, replay } = data;
  return <details className="shelf-details">
    <summary>Nguồn, phiên bản và kết quả phát lại</summary>
    <dl>
      {snapshot.freshnessSummary.map(row => <div key={row.observationId}>
        <dt>{row.sourceId}</dt><dd>{freshness[row.status]}</dd>
      </div>)}
      <div><dt>Bằng chứng</dt><dd>{snapshot.evidenceSummary.status}</dd></div>
      <div><dt>Xung đột</dt><dd>{snapshot.conflicts.length
        ? snapshot.conflicts.map(row => row.reasonCode).join(' · ') : 'Không ghi nhận'}</dd></div>
      <div><dt>Đồng hồ</dt><dd>{snapshot.clockSummary.join(', ') || 'Thiếu nguồn'} · {data.scope.clockId}</dd></div>
      <div><dt>Mặt bằng</dt><dd>{snapshot.geometrySummary.join(', ') || 'Chưa có'}</dd></div>
      <div><dt>Hiệu chuẩn</dt><dd>{snapshot.calibrationSummary.join(', ') || 'Chưa có'}</dd></div>
      {decision && <div><dt>Lý do</dt><dd>{decision.reasonCode}</dd></div>}
      {alert && <div><dt>Cảnh báo</dt><dd>{alert.lifecycle} · {alert.alertId}</dd></div>}
      {workItem && <div><dt>Việc cần xem xét</dt><dd>{workItem.status} · {workItem.workItemId}</dd></div>}
      <div><dt>Trạng thái quan sát</dt><dd>{replay.observedBeforeChecksum}</dd></div>
      <div><dt>Phát lại</dt><dd>{replay.replayChecksum}</dd></div>
    </dl>
    <p>Camera mô phỏng dùng chung giả định với nguồn tồn kho. Đồng hồ chưa được xác minh thực địa.
      Chưa chạy dữ liệu cửa hàng thật, chưa công bố dữ liệu chuẩn
      và chưa xác minh tác động kinh doanh.</p>
  </details>;
}

export function EvidenceStateSummary({ data, loading, unavailableReason, product, shelf, onRetry }: Props) {
  if (loading || !data) return <Section title="Đối chiếu tồn trên kệ" className="shelf-evidence">
    <div className="manager-inline-error" role="status">
      <p>{loading ? 'Đang kiểm tra nguồn mô phỏng…'
        : (unavailableReason ?? 'Chưa đối chiếu được phiên, vị trí kệ hoặc bằng chứng.') + ' Tạm giữ đề xuất.'}</p>
      {!loading && <Button onClick={onRetry}>Tải lại bằng chứng</Button>}
    </div>
  </Section>;
  const { decision, snapshot, simulatedState: simulation } = data;
  const conflict = snapshot.conflicts[0];
  const stale = snapshot.freshnessSummary.some(row => row.status === 'STALE');
  const sku = decision?.sku;
  const location = [product, shelf, sku].filter(Boolean).join(' · ');
  return <Section title="Đối chiếu tồn trên kệ" description={location || 'Cửa hàng mô phỏng'}
    action={<Status tone="warning">{data.mode}</Status>} className="shelf-evidence">
    {simulation.status === 'SIMULATION_ONLY' && decision?.state === 'CANDIDATE' && decision.zoneId && sku ?
      <div className="shelf-review">
        <div className="shelf-finding">
          <Status tone="warning">Đề xuất cần xem xét</Status>
          <h3>Hết hàng tại giây {number(snapshot.tick)}</h3>
          <p>Hai nguồn mô phỏng cùng báo hết hàng. Kiểm tra tồn trên kệ và lịch nhận trước khi đặt bổ sung.</p>
          <p>Nếu nhận sớm, cuối kỳ dự kiến còn {number(simulation.candidate.endingStock)} sản phẩm
            và {number(simulation.candidate.endingPendingUnits)} sản phẩm đang chờ nhận.</p>
          <ComparisonAction scope={data.scope} zone={decision.zoneId} simulation={simulation}/>
        </div>
        <Comparison simulation={simulation}/>
      </div> : <div className="shelf-hold" role="status">
        <TriangleAlert size={20} aria-hidden/>
        <div><h3>{conflict ? 'Các nguồn chưa thống nhất' : stale ? 'Nguồn đã cũ' : 'Chưa đủ bằng chứng'}</h3>
          {conflict && <ul>{conflict.sourceIds.map((source, i) => {
            const value = conflict.values[i];
            return <li key={source + i}>{source} · {value ? stock[value] : 'Chưa có số liệu'}</li>;
          })}</ul>}
          <p>{conflict ? 'Giữ cảnh báo để đối chiếu thủ công. Chưa thử lịch nhập.' :
            'Cần dữ liệu cùng kỳ còn hạn. Chưa tạo cảnh báo hoặc việc bổ sung hàng.'}</p>
        </div>
      </div>}
    <div className="shelf-status">
      {decision && <span>{conflict ? 'Chờ duyệt' : 'Cảnh báo đang mở'} · Việc chưa xử lý</span>}
      <span><CircleCheck size={16} aria-hidden/>Hai lần phát lại trùng khớp · Quan sát giữ nguyên</span>
    </div>
    <EvidenceDetails data={data}/>
  </Section>;
}
