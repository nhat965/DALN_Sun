import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { ErrorState, Loading } from '../../ui/primitives';
import { actionLabels, asDate, fmt, inspection, priorities, useInventory,
  type Detail, type Navigate, type Selection } from './contract';
import { putMark, readMark } from './inspectionNotes';
import { Filter } from './Catalog';

const share = (x: number | null) => x === null ? 'chưa đủ dữ liệu' : fmt(100*x, 2) + '%';
const positions = { proposed: 'Trong hạn mức', deferred: 'Ngoài hạn mức', monitoring: 'Theo dõi định kỳ' };

export function Inspection({ state: s, decision, workItem, selection, budget, navigate }: {
  state: Detail['state']; decision: NonNullable<Detail['decision']>; workItem: NonNullable<Detail['workItem']>;
  selection: Selection; budget: string; navigate: Navigate;
}) {
  const [open, setOpen] = useState(false);
  const scope = { ...selection, channel: s.channelId };
  const q = useInventory('inspection', { ...scope, budget }, inspection, open);
  const [note, setNote] = useState<string>(() => readMark(scope, { sku: s.productId, channel: s.channelId,
    action: decision.action, reason: decision.reasonCode }));
  const [error, setError] = useState('');
  const row = q.data;
  const review = row?.review;
  const peer = review?.peer;
  const shareOf = review?.selected.shortfallShare;
  const recent = review?.previous;
  const matches = row?.snapshot === s.checksum && review?.decisionId === decision.decisionId &&
    review?.workItemId === workItem.workItemId && shareOf === s.forecast.shortfallShare &&
    review.selected.action === decision.action && review.selected.reason === decision.reasonCode;
  return <details className="iv-panel iv-inspection" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Vì sao xếp việc này?</summary>
    {open && <div className="iv-comparison">
      <div>
        <Filter label="Lượt kiểm tra toàn cửa hàng" value={budget} values={{ 5: '5 lượt', 10: '10 lượt', 20: '20 lượt' }}
          onChange={budget => navigate({ budget, page: undefined })}/>
        {!q.isError && matches && row && <>
          <Filter label="Ghi dấu trong phiên" empty="Chưa đánh dấu" value={note}
            values={{ 'Đã đọc': 'Đã đọc', 'Cần đối chiếu': 'Cần đối chiếu' }}
            onChange={value => {
              try { putMark(scope, row, value); setNote(value); setError(''); }
              catch (e) { setError(e instanceof Error ? e.message : 'Không ghi được dấu.'); }
            }}/>
          {error && <p className="iv-warning" role="alert">{error}</p>}
          <p className="iv-note">Việc vẫn mở. Để giữ dấu sau khi tải lại, vào Công việc ngày {asDate(s.businessDate)} và chọn Lưu phiếu.</p>
          {note && <button className="iv-link" onClick={() => navigate({ tab: 'queue', review: undefined }, true)}>
            Xem phiếu kiểm tra <ArrowRight size={16}/></button>}
        </>}
      </div>
      {q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()}/> :
        !row ? <Loading label="Đang so sánh các việc đến hạn…"/> :
        !matches || !review || !recent ? <ErrorState error={new Error('Thứ tự và số tồn khác phiên bản. Hãy mở lại nguồn.')}
          onRetry={() => void q.refetch()}/> : <>
          <div>
            <h3>{s.productId} · {actionLabels[decision.action]}</h3>
            <p role="status"><b>{positions[review.position]}</b>
              {review.selected.rank && ' · Hạng ' + fmt(review.selected.rank) + ' / ' + fmt(row.due) + ' việc đến hạn'}</p>
            {review.position === 'monitoring' ? <p>Chưa đến kỳ xem lại. Việc vẫn mở và chưa chiếm lượt.</p> :
              review.selected.rank === 1 ? <p>Đứng đầu danh sách đến hạn của cửa hàng.</p> :
                <p>Xếp trước mã này có {[
                  review.ahead.higherPriority > 0 && fmt(review.ahead.higherPriority) + ' việc ưu tiên cao hơn',
                  review.ahead.largerShare > 0 && fmt(review.ahead.largerShare) + (shareOf === null ?
                    ' việc cùng mức có đủ dữ liệu tính tỷ lệ bán vượt tồn' : ' việc cùng mức có tỷ lệ bán vượt tồn lớn hơn'),
                  review.ahead.stableOrder > 0 && fmt(review.ahead.stableOrder) + ' việc hòa điểm, xếp theo mã hàng và kênh',
                ].filter(Boolean).join(', ')}.</p>}
            <p>Ưu tiên {priorities[decision.priority].toLowerCase()} · Tỷ lệ bán vượt tồn trong lịch sử {share(s.forecast.shortfallShare)}</p>
            {s.forecast.comparisonUnits && <p className="iv-note">Tỷ lệ giả định mỗi đơn vị bán tương ứng một đơn vị tồn. Cần kiểm tra lại quy cách.</p>}
            {recent.periods > 0 && <p>Trong {recent.periods} kỳ trước có <b>{recent.sameReason} kỳ</b> cùng lý do kiểm tra
              {recent.last && ', gần nhất ngày ' + asDate(recent.last)}. Đây là đề xuất theo lịch sử.</p>}
          </div>
          {peer ? <div className="iv-cutoff">
            <p><b>{review.position === 'proposed' ? 'Việc đầu tiên chờ lượt' : 'Lượt cuối trong hạn mức'}</b></p>
            <button className="iv-link" onClick={() => navigate({ tab: 'product', sku: peer.productId,
              channel: peer.channelId, review: undefined }, true)}>
              #{peer.rank} · {peer.productId}{peer.channelId !== '-' && ' · ' + peer.channelId}<ArrowRight size={16}/></button>
            <p>{actionLabels[peer.action]} · Ưu tiên {priorities[peer.priority].toLowerCase()}</p>
            <p>{review.reason === 'PRIORITY' ? 'Thứ tự do mức ưu tiên quyết định.' :
              review.reason === 'STABLE_ORDER' ? 'Hai việc hòa điểm. Thứ tự mã hàng và kênh chỉ để chia lượt, chưa chứng minh việc nào khẩn cấp hơn.' :
                'Cùng mức ưu tiên. Tỷ lệ bán vượt tồn của mã đang xem là ' + share(shareOf ?? null) + ', của mã so sánh là ' + share(peer.shortfallShare) + '.'}</p>
          </div> : review.position === 'proposed' && <p>Đủ lượt cho tất cả việc đến hạn.</p>}
        </>}
    </div>}
  </details>;
}
