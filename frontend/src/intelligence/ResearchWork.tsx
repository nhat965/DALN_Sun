import { ArrowRight, Bell, ChevronLeft, ChevronRight, FileSearch, History, ListChecks } from 'lucide-react';
import type { Evidence } from '../types-ui';
import { Button, Status } from '../ui/primitives';
import type { Replay, Signal } from './api';
import { amount, availability, dateLabel, factors, horizonLabel, method, pad, pct, resultLabel } from './format';

function modelFacts(explanation: Replay['explanation']) {
  return factors(explanation).map(v => ({ label: v.label, value: v.value + ' · ' + v.direction + ' điểm mô hình' }));
}

export function detail(data: Replay): Evidence {
  const { snapshot, scope, behavior, forecasts, events } = data;
  const observation = snapshot.observation;
  const selected = forecasts.find(v => v.horizon === scope.horizon)!;
  return {
    title: 'Cửa hàng ' + scope.store + ' · SKU ' + scope.product, source: 'FreshRetailNet-50K · DIAGNOSTIC',
    classification: 'real', summary: 'Trạng thái theo nhãn nhà phát hành. Mức bán đã chuẩn hóa. Không có dữ liệu số lượng tồn, giá bán hay phiếu nhập kho.',
    facts: [
      { label: 'Ngày và ô giờ', value: dateLabel(scope.date) + ' · ' + pad(scope.hour) + '–' + pad(scope.hour + 1) + 'h' },
      { label: 'Bản ghi nguồn', value: observation.lineage.sourceReference },
      { label: 'Quan sát', value: availability(snapshot.value) },
      { label: 'Dự báo', value: pct(selected.score) + ' · ' + horizonLabel(selected.horizon) },
      { label: 'Ngưỡng', value: pct(selected.threshold) + ' · ' + method(selected.method) },
      ...modelFacts(data.explanation),
      { label: 'Hết hàng cùng ô', value: behavior.sameHourOut + '/' + behavior.days + ' ngày trước' },
      ...(selected.outcome ? [{ label: 'Hậu kiểm', value: resultLabel(selected.outcome) }] : []),
      { label: 'Phiên bản', value: data.revision.slice(0, 12) },
    ],
    raw: { snapshot, events, forecasts, behavior, explanation: data.explanation, followUp: data.followUp,
      release: data.release, replayChecksum: data.replayChecksum },
  };
}

function workDetail(t: Signal, data: Replay): Evidence {
  const { decision, outcome, active, history } = t;
  const { store, date } = data.scope;
  return {
    title: 'Rà soát SKU ' + t.product, source: 'FreshRetailNet-50K · RESEARCH ONLY', classification: 'real',
    summary: 'Điểm rủi ro ' + pct(decision.score) + ' đạt ngưỡng ' + pct(decision.threshold) +
      '. Đề xuất kiểm tra tình trạng hàng chỉ dùng cho nghiên cứu. Chưa xác định thời gian can thiệp thực tế.',
    facts: [
      { label: 'Cửa hàng', value: store + ' · ' + dateLabel(date) },
      { label: 'Lập dự báo', value: pad(t.hour + 1) + 'h · cuối ô ' + pad(t.hour) + 'h · ' + decision.sourceReference },
      { label: 'Thời hạn', value: 'Đến nhãn hết hàng đầu tiên hoặc ' + pad(decision.expiresAfterHour + 1) + 'h' },
      { label: 'Hiệu lực tại mốc', value: active ? 'Còn hiệu lực' :
        outcome.status === 'HIT' ? 'Đã ghi nhận hết hàng' : 'Đã hết thời hạn' },
      { label: 'Đối chiếu', value: resultLabel(outcome) },
      ...modelFacts(t.explanation),
      { label: 'Mức bán lũy kế', value: amount(history.today) + ' · chuẩn hóa' },
      { label: 'Tỷ lệ hết hàng trước đó', value: pct(history.outRate) + ' trong ' + history.days + ' ngày' },
      { label: 'Giao việc', value: 'Không gán người, không tự đặt hàng' },
    ],
    raw: { ...t, model: data.modelVersion, revision: data.revision, release: data.release },
  };
}

type PagerProps = { value: { page: number; total: number; size: number }; label: string; move: (page: number) => void };
function Pager({ value: { page, total, size }, label, move }: PagerProps) {
  if (total <= size) return null;
  return <div className="ri-pager">
    <span>{page * size + 1}–{Math.min(total, (page + 1) * size)} / {total}</span>
    <Button aria-label={label + ' trước'} disabled={page === 0} onClick={() => move(page - 1)}><ChevronLeft size={15}/></Button>
    <Button aria-label={label + ' sau'} disabled={(page + 1) * size >= total} onClick={() => move(page + 1)}><ChevronRight size={15}/></Button>
  </div>;
}

type RankProps = {
  data: Replay; kind: string; setKind: (v: string) => void; risk: string; setRisk: (v: string) => void;
  promotion: string; setPromotion: (v: string) => void; jump: (product: number) => void; page: (n: number) => void;
};

export function Ranking({ data, kind, setKind, risk, setRisk, promotion, setPromotion, jump, page }: RankProps) {
  const { ranking, scope } = data;
  const observed = kind === 'observed';
  const empty = data.snapshot.observation.lineage.split === 'train' ? 'Chỉ có điểm dự báo từ 26/06. Hãy xem trạng thái quan sát.'
    : ranking.eligible === 0 ? scope.horizon === 16 ? 'Chọn ô 21h để xem dự báo cho ngày sau.'
      : 'Ô này không có SKU đủ điều kiện dự báo. Hãy lùi giờ hoặc xem trạng thái quan sát.'
      : 'Không tìm thấy SKU thỏa bộ lọc.';
  return <section className="ri-sheet ri-ranking" aria-label="Xếp hạng sản phẩm">
    <header className="ri-row">
      <h2>{observed ? 'Trạng thái hàng' : 'Xếp hạng rủi ro'}</h2>
      <span>{observed ? 'OBSERVED' : 'PREDICTION'}</span>
    </header>
    <div className="ri-switch">
      <button aria-pressed={!observed} onClick={() => setKind('prediction')}>Dự báo</button>
      <button aria-pressed={observed} onClick={() => setKind('observed')}>Quan sát</button>
    </div>
    <div className="ri-rank-filters">
      {!observed && <select aria-label="Mức rủi ro" value={risk} onChange={e => setRisk(e.target.value)}>
        <option value="all">Mọi mức rủi ro</option><option value="above">Đạt ngưỡng</option>
        <option value="high">Từ 50%</option><option value="below">Dưới ngưỡng</option>
      </select>}
      {scope.review && <select aria-label="Khuyến mãi" value={promotion} onChange={e => setPromotion(e.target.value)}>
        <option value="all">Khuyến mãi</option><option value="yes">Có hoạt động</option>
        <option value="no">Không hoạt động</option>
      </select>}
    </div>
    <p className="ri-mini">{observed ? 'Hết hàng trước, sau đó theo mức bán' : horizonLabel(scope.horizon) + ' · chỉ SKU có hàng'}
      {scope.review && ' · có hậu kiểm'}</p>
    <ol className="ri-ranks">
      {ranking.results.map((r, index) => <li key={r.product}>
        <button onClick={() => jump(r.product)} aria-pressed={r.product === scope.product}
          aria-label={'Xem SKU ' + r.product + ' · ' + (observed ? availability(r.status) : pct(r.score))}>
          <span className="ri-place">{ranking.page * ranking.size + index + 1}</span>
          <span><b>SKU {r.product}</b>
            <small>{observed ? 'Bán ' + amount(r.sale) + (r.duration ? ' · ' + r.duration + ' ô hết' : '') :
              scope.review ? resultLabel(r.outcome) : 'Cùng giờ hết ' + r.history.sameHourOut + '/' + r.history.days + ' ngày'}</small>
          </span>
          <span className={r.above || r.stock === 1 ? 'ri-above' : ''}>
            <b>{observed ? availability(r.status) : pct(r.score)}</b>
            {!observed && <meter min={0} max={1} value={r.score ?? 0} aria-label={'Rủi ro SKU ' + r.product}/>}
          </span>
          <ChevronRight size={14}/>
        </button>
      </li>)}
    </ol>
    {!ranking.results.length && <p className="ri-empty">{empty}</p>}
    <Pager label="Trang xếp hạng" value={ranking} move={page}/>
  </section>;
}

type QueueProps = { data: Replay; page: (n: number) => void; jump: (id: number, hour: number) => void;
  capacity: string; setCapacity: (v: string) => void; evidence: (e: Evidence) => void };

export function WorkQueue({ data, jump, page, evidence, capacity, setCapacity }: QueueProps) {
  const { queue, scope } = data;
  return <section className="ri-sheet ri-work" aria-label="Việc cần rà soát">
    <header className="ri-row">
      <h2><ListChecks size={19}/>Cảnh báo và việc rà soát</h2>
      <label>Giới hạn mỗi cửa hàng mỗi ngày
        <select value={capacity} onChange={e => setCapacity(e.target.value)}>
          <option value="0">Không báo</option>
          {[5, 10, 20].map(v => <option value={v} key={v}>Tối đa {v}</option>)}
          <option value="threshold">Theo ngưỡng</option>
        </select>
      </label>
    </header>
    <p className="ri-caption">
      <strong>{queue.active} còn hiệu lực</strong> trong {queue.total} cảnh báo đã tạo từ đầu ngày.
      Dự báo 3 giờ cho toàn cửa hàng. Chưa giao việc cho nhân viên.
    </p>
    {queue.total > 0 ? <div className="ri-scroll"><table>
      <thead><tr><th>Sản phẩm</th><th>Từ khi lập đến hạn</th><th>Rủi ro</th><th>Ưu tiên</th>
        <th>Đối chiếu</th><th>Tại mốc phát</th><th>Chi tiết</th></tr></thead>
      <tbody>{queue.items.map(item => <tr key={item.alert.alertId}>
        <th><button onClick={() => jump(item.product, item.hour)} aria-label={'Tua đến SKU ' + item.product + ' ô ' + item.hour + 'h'}>
          <History size={14}/>SKU {item.product}</button></th>
        <td data-label="Khoảng dự báo">{pad(item.hour + 1)}h <ArrowRight size={13}/> {pad(item.decision.expiresAfterHour + 1)}h</td>
        <td data-label="Rủi ro">{pct(item.decision.score)}</td>
        <td data-label="Ưu tiên">{item.decision.priority === 'HIGH' ? 'Cao' : 'Xem xét'}</td>
        <td data-label="Đối chiếu">{resultLabel(item.outcome)}</td>
        <td data-label="Tại mốc phát">{item.active ? <Status tone="warning"><Bell size={12}/>Đang mở</Status> :
          item.outcome.status === 'HIT' ? 'Đã ghi nhận hết' : 'Đã hết hạn'}</td>
        <td><Button variant="ghost" onClick={() => evidence(workDetail(item, data))}
          aria-label={'Lý do cảnh báo SKU ' + item.product + ' ô ' + item.hour + 'h'}><FileSearch size={15}/>Lý do</Button></td>
      </tr>)}</tbody>
    </table></div> : <p className="ri-empty">{capacity === '0' ? 'Đang áp dụng chính sách không cảnh báo.' :
      data.snapshot.observation.lineage.split === 'train' ? 'Tập huấn luyện chỉ có quan sát lịch sử.' :
        'Đến cuối ô ' + pad(scope.hour) + 'h chưa có dự báo 3 giờ đạt ngưỡng.'}</p>}
    <Pager label="Trang công việc" value={queue} move={page}/>
  </section>;
}
