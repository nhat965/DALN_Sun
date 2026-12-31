import { ArrowRight, CircleCheck, TriangleAlert } from 'lucide-react';
import { shelfComparisonControls, type EvidenceState } from './evidence-state';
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

function ComparisonAction({ scope: { start, end }, zone, simulation }: {
  scope: EvidenceState['scope']; zone: string; simulation: Projection;
}) {
  // Native GET replaces the previous query. Only the verified workspace
  // parameters are submitted, even from a saved layout or a different ETA.
  const { sku } = simulation;
  const url = makeWorkspaceUrl(new URL(import.meta.url), {
    mode: 'SIMULATION', route: 'what-if-inventory', bin: 'all', research: initialResearch,
    analytics: { start, end, zone, sku, layout: 'fixture' },
    selected: { kind: 'sku', id: sku, source: 'synthetic' },
    decisions: { inventory: shelfComparisonControls(simulation) },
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

const channel = { INVENTORY: 'Tồn kho mô phỏng', CAMERA: 'Camera mô phỏng' };
const evidence = { CANDIDATE: 'Đề xuất cần xem xét', HOLD_FOR_REVIEW: 'Chờ đối chiếu', BLOCKED: 'Chưa đủ bằng chứng' };

function EvidenceTrace({ data }: { data: EvidenceState }) {
  const { snapshot, decision, alert, workItem, replay } = data;
  return <details className="shelf-trace">
    <summary>Mã truy vết và kiểm tra toàn vẹn</summary>
    <dl>
      <div><dt>Trạng thái bằng chứng</dt><dd>{snapshot.evidenceSummary.status}</dd></div>
      <div><dt>Giới hạn phát hành</dt><dd>{snapshot.releaseState}</dd></div>
      {workItem && <div><dt>Công việc</dt><dd>{workItem.status} · <code>{workItem.workItemId}</code></dd></div>}
      {alert && <div><dt>Cảnh báo</dt><dd>{alert.lifecycle} · <code>{alert.alertId}</code></dd></div>}
      {decision && <div><dt>Quyết định</dt><dd><code>{decision.decisionId}</code><br/>{decision.reasonCode}</dd></div>}
      {snapshot.conflicts.map(review => <div key={review.conflictId}>
        <dt>Đối chiếu</dt><dd><code>{review.reviewReference}</code><br/>{review.reasonCode}</dd>
      </div>)}
      <div><dt>Bản ghi trạng thái</dt><dd><code>{snapshot.snapshotId}</code></dd></div>
      {snapshot.lineage.map(row => <div key={row.observationId}>
        <dt>{channel[row.sourceType]}</dt>
        <dd><code>{row.sourceId}</code> · v{row.sourceVersion}<br/><code>{row.observationId}</code><br/>Manifest · <code>{row.manifestId}</code></dd>
      </div>)}
      <div><dt>Lượt phát lại</dt><dd><code>{replay.replayId}</code></dd></div>
      <div><dt>SHA-256 quan sát trước và sau</dt><dd><code>{replay.observedBeforeChecksum}</code></dd></div>
      <div><dt>SHA-256 {data.simulatedState.status === 'WITHHELD' ? 'phản hồi tạm giữ' : 'mô phỏng'}</dt>
        <dd><code>{replay.simulatedChecksum}</code></dd></div>
      <div><dt>SHA-256 phát lại</dt><dd><code>{replay.replayChecksum}</code></dd></div>
    </dl>
  </details>;
}

function EvidenceDetails({ data }: { data: EvidenceState }) {
  const { snapshot, decision, workItem, simulatedState: simulation } = data;
  const observation = decision && data.observedState[decision.objectReference];
  const projected = decision && simulation.status === 'SIMULATION_ONLY' && simulation.projection[decision.objectReference];
  const status = snapshot.evidenceSummary.status;
  return <details className="shelf-details">
    <summary>Nguồn, phiên bản và kết quả phát lại</summary>
    <dl>
      <div><dt>Trạng thái quan sát</dt><dd>{observation?.status === 'HOLD_FOR_REVIEW' ? 'Chưa kết luận do xung đột'
        : observation?.value ? `${stock[observation.value]} · giây ${number(snapshot.tick)}`
        : 'Chưa có quan sát đủ điều kiện'}</dd></div>
      <div><dt>Sau mô phỏng</dt><dd>{projected && simulation.status === 'SIMULATION_ONLY'
        ? `${stock[projected.value]} · sau ${number(simulation.horizonDays)} ngày` : 'Chưa thử lịch nhập'}</dd></div>
      <div><dt>Bằng chứng</dt><dd>{evidence[status]}</dd></div>
      {snapshot.lineage.map((row, index) => <div key={row.observationId}>
        <dt>{channel[row.sourceType]}</dt><dd>{freshness[snapshot.freshnessSummary[index].status]} · phiên bản {row.sourceVersion}</dd>
      </div>)}
      <div><dt>Xung đột</dt><dd>{snapshot.conflicts.length ? 'Hai nguồn báo khác nhau'
        : status === 'BLOCKED' ? 'Chưa đủ dữ liệu đối chiếu' : 'Không ghi nhận'}</dd></div>
      {workItem && <div><dt>Việc cần xem xét</dt><dd>{workItem.priority === 'HIGH'
        ? 'Ưu tiên cao' : 'Cần đối chiếu'} · Chưa phân công</dd></div>}
      <div><dt>Đồng hồ</dt><dd>{snapshot.clockSummary.join(', ') || 'Thiếu nguồn'} · {data.scope.clockId}</dd></div>
      <div><dt>Mặt bằng</dt><dd>{snapshot.geometrySummary.join(', ') || 'Chưa có'}</dd></div>
      <div><dt>Hiệu chuẩn</dt><dd>{snapshot.calibrationSummary.join(', ') || 'Chưa có'}</dd></div>
    </dl>
    <p>Camera mô phỏng dùng chung giả định với nguồn tồn kho. Đồng hồ chưa được xác minh thực địa.
      Chưa chạy dữ liệu cửa hàng thật, chưa công bố dữ liệu chuẩn
      và chưa xác minh tác động kinh doanh.</p>
    <EvidenceTrace data={data}/>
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
          {conflict && <ul>{snapshot.lineage.map((row, i) => {
            const value = conflict.values[i];
            return <li key={row.observationId}>{channel[row.sourceType]} · {value ? stock[value] : 'Chưa có số liệu'} · {freshness[conflict.freshnessStatuses[i]]}</li>;
          })}</ul>}
          <p>{conflict && stale ? 'Cần cập nhật cả hai nguồn trước khi đối chiếu. Cảnh báo vẫn mở.'
            : conflict ? 'Giữ cảnh báo để đối chiếu thủ công. Chưa thử lịch nhập.'
            : 'Cần dữ liệu cùng kỳ còn hạn. Chưa tạo cảnh báo hoặc việc bổ sung hàng.'}</p>
        </div>
      </div>}
    <div className="shelf-status">
      {decision && <span>{conflict ? 'Chờ duyệt' : 'Cảnh báo đang mở'} · Việc chưa xử lý</span>}
      <span><CircleCheck size={16} aria-hidden/>Hai lần phát lại trùng khớp · Quan sát giữ nguyên</span>
    </div>
    <EvidenceDetails data={data}/>
  </Section>;
}
