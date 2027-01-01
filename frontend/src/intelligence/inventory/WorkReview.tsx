import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock } from 'lucide-react';
import { Empty, ErrorState, Loading } from '../../ui/primitives';
import { actionLabels, asDate, fmt, issueLabels, statusLabels, type Listing, type Navigate, type Selection } from './contract';
import type { Note } from './inspectionNotes';
import type { Followed, WorkLink, WorkReview } from './workReviewContract';

type Props = { scope: Selection; last: string; navigate: Navigate; budget: string } &
  ({ ticket: WorkLink; listing?: never; notes?: never } | { listing: Listing; notes: Note[]; ticket?: never });
const changeLabels = { SAME_RECORD: 'Cùng dòng tồn', OTHER_RECORD: 'Dòng tồn khác',
  MISSING: 'Thiếu số tồn', FIRST_AFTER_GAP: 'Có số sau mốc thiếu' };
const label = (row: Followed) => row.sku + (row.channel === '-' ? '' : ' · ' + row.channel);
const reason = (c: Followed['check']) => issueLabels[c.reason] ?? statusLabels[c.reason as keyof typeof statusLabels];

function Timeline({ row, navigate }: { row: Followed; navigate: Navigate }) {
  const changed = row.days.find(t => ['FIRST_AFTER_GAP','OTHER_RECORD'].includes(t.change));
  const repeated = row.days.filter(t => t.sameDue).length;
  return <>
    <div className="iv-bar">
      <h3>{label(row)} · {actionLabels[row.check.action]}</h3>
      <span>{row.rank ? 'Hạng ' + fmt(row.rank) : 'Theo dõi định kỳ'}</span>
    </div>
    <p><b>{reason(row.check)}</b> vào {asDate(row.day)}. {row.days.length > 0 &&
      <>Cùng việc đến hạn trong <b>{repeated}/{row.days.length} ngày</b> sau mốc.
        {' '}{changed ? 'Có dòng tồn mới từ ' + asDate(changed.day) + '.' :
          row.record ? 'Chưa có dòng tồn khác.' : 'Chưa ghi nhận được số tồn.'}</>}</p>
    <div className="iv-scroll" tabIndex={0} role="region" aria-label="Diễn biến sau ngày chốt">
      <table>
        <thead><tr><th>Ngày</th><th>Số tồn</th><th>So với mốc</th><th>Lý do kiểm tra</th><th>Lịch</th></tr></thead>
        <tbody>{[row, ...row.days].map(p => <tr key={p.day}>
          <th scope="row"><button className="iv-link" onClick={() => navigate({ tab: 'replay', date: p.day,
            sku: row.sku, channel: row.channel, review: undefined, page: undefined, rotation: undefined }, true)}>
            {asDate(p.day)}</button></th>
          <td>{p.stock === null ? 'Chưa rõ' : fmt(p.stock)}</td>
          <td>{'change' in p ? changeLabels[p.change] : 'Mốc đã chọn'}</td>
          <td>{p.check ? reason(p.check) : 'Không có đề xuất'}</td>
          <td>{!p.check ? '—' : !p.check.due ? 'Theo dõi' : 'sameDue' in p ?
            p.sameDue ? 'Cùng việc đến hạn' : 'Việc khác đến hạn' : 'Đến hạn'}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p className="iv-note">Chọn ngày để phát lại đúng dữ liệu đã biết ở ngày đó. Các số đều theo đơn vị tồn của nguồn.</p>
    <details><summary>Dòng tồn và liên kết công việc</summary>
      {[row, ...row.days].map(p => <p key={p.day}>
        <b>{asDate(p.day)}</b> · {p.record ? <>{p.record} · Hiệu lực từ {asDate(p.effectiveFrom!)}</> : 'Chưa có dòng tồn'}
        {p.check && <> · {actionLabels[p.check.action]} · <code>{p.check.workItemId}</code></>}
        <br/>Mã trạng thái <code>{p.snapshot}</code>
      </p>)}
    </details>
  </>;
}

function Summary({ data, navigate }: { data: WorkReview; navigate: Navigate }) {
  const [selected, setSelected] = useState(0);
  const row = data.rows[selected] ?? data.rows[0];
  if (!row) return <Empty title="Không có việc đến hạn" description="Danh sách đề xuất trống tại ngày đã chọn."/>;
  return <div className="iv-follow-body">
    <p className="iv-warning" role="status"><b>Hậu kiểm · {asDate(data.date)} đến {asDate(data.through)}</b>
      {' '}· Dữ liệu sau ngày chốt chỉ dùng để đối chiếu. Việc tại mốc vẫn mở, chưa có xác nhận đã kiểm tra.</p>
    {data.available < 7 && <p><b>{data.available ? 'Chỉ có ' + data.available + ' ngày sau mốc.' :
      'Đã tới cuối kỳ dữ liệu.'}</b> Mốc vượt cuối kỳ chưa thể đánh giá.</p>}
    {data.selection === 'PROPOSED' && <>
      <h3>Đối chiếu {data.rows.length} lượt đề xuất toàn cửa hàng</h3>
      <p>Có {fmt(data.due)} việc đến hạn. Giữ nguyên {data.rows.length} lượt đầu theo thứ tự gốc, kể cả việc ngoài bộ lọc.</p>
      <div className="iv-follow-horizons">
        {data.horizons.map(({ days, counts: c }) => <div key={days}>
          <b>Ngày thứ {days}</b>
          {c ? <>
            <strong>{c.sameDue}/{data.rows.length} cùng việc đến hạn</strong>
            <span>Dòng tồn khác <b>{c.otherRecord}</b></span>
            <span>Có số sau mốc thiếu <b>{c.firstAfterGap}</b></span>
            <span>Cùng dòng tồn <b>{c.sameRecord}</b></span>
            <span>Thiếu số tồn <b>{c.missing}</b></span>
          </> : <span>Vượt cuối kỳ</span>}
        </div>)}
      </div>
      <label>Mã trong danh sách đề xuất
        <select value={selected} onChange={e => setSelected(Number(e.target.value))}>
          {data.rows.map((v,i) => <option key={v.check.workItemId} value={i}>#{v.rank} · {label(v)} · {reason(v.check)}</option>)}
        </select>
      </label>
    </>}
    <Timeline key={row.snapshot} row={row} navigate={navigate}/>
    <p className="iv-note">Cùng việc nghĩa là trùng mã, kênh, hành động và lý do chính. Dòng tồn khác có thể ghi cùng số,
      chưa chứng minh có kiểm đếm mới. Thiếu số tồn hoặc hết cảnh báo chưa xác nhận đã xử lý.</p>
    <details><summary>Phạm vi hậu kiểm</summary>
      <p>{data.store} · {data.reference} · {data.version}</p>
      <p>Đầu vào tại mốc <code>{data.inputChecksum}</code></p>
      <p>Kết quả hậu kiểm <code>{data.outputChecksum}</code></p>
    </details>
  </div>;
}

function Results({ scope, last, budget, navigate, listing, ticket }: Pick<Props, 'scope'|'last'|'budget'|'navigate'|'listing'|'ticket'>) {
  const { dataset, revision, index, store, date } = scope;
  const query = { dataset, revision, index, store, date, budget, review: '1', ...(ticket && {
    sku: ticket.sku, channel: ticket.channel, work: ticket.workItemId, snapshot: ticket.snapshot,
  }) };
  const q = useQuery({ queryKey: ['inventory-v1','inspection-review', query, last], retry: false, gcTime: 0,
    queryFn: async ({ signal }) => (await import('./workReviewContract')).readWorkReview(query, last, signal) });
  const retry = () => void q.refetch();
  if (q.isError) return <ErrorState error={q.error} onRetry={retry}/>;
  const data = q.data;
  if (!data) return <Loading label="Đang đối chiếu từng ngày sau mốc…"/>;
  const work = data.rows[0]?.check;
  if (listing && (listing.counts.due !== data.due || listing.proposed !== data.rows.length ||
    listing.items.some(item => {
      if (!item.rank || item.rank > data.budget) return false;
      const row = data.rows[item.rank - 1];
      return !row || row.sku !== item.productId || row.channel !== item.channelId || row.stock !== item.onHand ||
        row.check.action !== item.review?.action || row.check.reason !== item.review?.reasonCode;
    })) || ticket && (work?.action !== ticket.action || work?.reason !== ticket.reason || work?.decisionId !== ticket.decisionId)) {
    return <ErrorState error={new Error('Phiếu và công việc tại ngày chốt khác nhau.')} onRetry={retry}/>;
  }
  return <Summary key={data.inputChecksum} data={data} navigate={navigate}/>;
}

export function WorkFollowUp(props: Props) {
  const [open, setOpen] = useState(false);
  const [work, setWork] = useState('');
  const { ticket, notes, listing } = props;
  if (!['set-c', 'set-d'].includes(props.scope.dataset)) return null;
  const marked = ticket ?? notes?.find(row => row.workItemId === work);
  return <details className={'iv-follow' + (ticket ? ' iv-panel' : '')} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><CalendarClock size={16}/> Hậu kiểm 7 ngày {ticket ? 'của công việc' : 'sau đề xuất'}</summary>
    {open && <>
      {!!notes?.length && <label>Phạm vi hậu kiểm
        <select value={marked?.workItemId ?? ''} onChange={e => setWork(e.target.value)}>
          <option value="">Toàn bộ lượt đề xuất</option>
          {notes.map(n => <option key={n.workItemId} value={n.workItemId}>{n.sku} · {n.channel} · {n.note}</option>)}
        </select>
      </label>}
      <Results {...props} listing={marked ? undefined : listing} ticket={marked}/>
    </>}
  </details>;
}
