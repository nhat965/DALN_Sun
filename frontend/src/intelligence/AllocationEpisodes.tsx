import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, Loading } from '../ui/primitives';
import { earlyCauses, earlyCount, earlyStatuses, episodePage, fetchAllocation, missedReasons, reasons,
  type AllocationResult, type EpisodePosition, type EpisodeView, type Policy } from './allocationApi';
import { DayCapacity } from './AllocationCapacity';
import { dateLabel, pad } from './format';

type Props = {
  scope: AllocationResult['scope'];
  pin: string;
  position: EpisodePosition;
  move: (position: EpisodePosition) => void;
  select: (sku: number, hour: number) => void;
};
const situation = { NEAR: 'Đã báo sát giờ', MISSED: 'Đã bỏ sót' };
const sides = ['A','B'] as const;

function EarlySignals({ counts, filter, change, policy, compare }: {
  counts: Record<EpisodeView, number>; filter: EpisodeView; change: (v: EpisodeView) => void;
  policy: Policy; compare: Policy;
}) {
  return <details className="al-miss-day al-early-signals" open={filter.includes('.') || undefined}>
    <summary>Trước đó đã có tín hiệu để báo sớm chưa?</summary>
    <p>Chỉ xét hai mốc cách ô bắt đầu hết hàng 2 hoặc 3 ô. Mỗi đợt được tính một lần cho mỗi bên.
      Bấm một số để xem các SKU và mốc tương ứng.</p>
    <div className="al-early-grid">{earlyStatuses.map(status => <table key={status} className="al-summary">
      <caption>{situation[status]}</caption>
      <thead><tr><th scope="col">Tại mốc sớm</th><th scope="col">{policy}</th><th scope="col">{compare}</th></tr></thead>
      <tbody>{earlyCauses.map(reason => <tr key={reason}>
        <th scope="row">{reasons[reason]}</th>
        {sides.map(side => {
          const key = `${side}.${status}.${reason}` as const;
          const n = counts[key];
          return <td key={key}><button className="ri-link" type="button" aria-pressed={filter === key} disabled={!n}
            aria-label={[side === 'A' ? policy : compare, situation[status], reasons[reason], n+' đợt'].join(' · ')}
            onClick={() => change(filter === key ? 'different' : key)}>{n}</button></td>;
        })}
      </tr>)}</tbody>
      <tfoot><tr><th scope="row">Có điểm đạt ngưỡng</th>
        {sides.map(side => {
          const total = earlyCount(counts,side,status);
          const qualified = earlyCount(counts,side,status,['COOLDOWN','DEFERRED','EXHAUSTED']);
          return <td key={side}>{total ? qualified+' / '+total : '—'}</td>;
        })}
      </tr></tfoot>
    </table>)}</div>
    <p>Ô mở đầu, giờ hết hàng trước đó hoặc dữ liệu thiếu có thể làm mất mốc sớm.
      Khi có nhiều lý do, ưu tiên giữ lượt, hết lượt, chặn trùng rồi dưới ngưỡng. Nếu cùng lý do, mở mốc gần nhất.
      Có tín hiệu chưa đảm bảo còn lượt để xử lý.</p>
  </details>;
}

const size = 5;
export function AllocationEpisodes({ scope, pin, select, position, move }: Props) {
  const { store, date, policy, compare, modelVersion } = scope;
  const { filter, page } = position;
  const turn = (page: number) => move({ filter, page });
  const change = (filter: EpisodeView) => move({ filter, page: 0 });
  const args = new URLSearchParams({ store: String(store), date, policy, compare, model: modelVersion,
    view: 'review', filter, page: String(page), size: String(size) }).toString() + '&' + pin;
  const result = useQuery({
    queryKey: ['allocation', 'episodes', args], enabled: scope.review, retry: false,
    staleTime: 60_000, gcTime: 90_000,
    queryFn: async ({ signal }) => {
      const r = await fetchAllocation('allocation-episodes', episodePage, args, signal);
      if (r.store !== store || r.date !== date || r.policy !== policy || r.compare !== compare ||
          r.policy === r.compare || r.page !== page || r.filter !== filter || r.modelVersion !== modelVersion)
        throw Error('REVISION_CHANGED');
      return r;
    },
  });
  if (!scope.review) return null;
  const labels = {
    different: 'Kết quả khác nhau', onlyA: 'Chỉ '+policy+' báo', onlyB: 'Chỉ '+compare+' báo',
    earlier: compare+' báo sớm, '+policy+' báo sát', later: compare+' báo sát, '+policy+' báo sớm',
    both: 'Cả hai cùng báo', neither: 'Cả hai bỏ sót', unreachable: 'Không có mốc hợp lệ', all: 'Mọi đợt',
  };
  const data = result.data;
  const n = data?.counts[filter] ?? 0;
  const timing = filter.includes('.');
  const timingReason = earlyCauses.find(k => filter.endsWith('.'+k));
  const selectedTiming = timing && timingReason ? [filter.startsWith('A.') ? policy : compare,
    filter.includes('.NEAR.') ? 'Sát giờ' : 'Bỏ sót', reasons[timingReason]].join(' · ') : null;
  return <section className="ri-sheet al-daily" aria-label="Đối chiếu từng đợt">
    <header className="ri-row">
      <div><h2>Đợt hết hàng trong cửa hàng</h2>
        <p className="ri-caption">Cửa hàng {store} · {dateLabel(date)} · Nhãn cả ngày, đủ {scope.products} SKU</p>
      </div>
      <label>Lọc đợt hết hàng
        <select value={filter} onChange={e => change(e.target.value as EpisodeView)}>
          {selectedTiming && <option value={filter}>{selectedTiming}</option>}
          {(Object.keys(labels) as (keyof typeof labels)[]).map(k => <option value={k} key={k}>
            {labels[k]}{data ? ' ('+data.counts[k]+')' : ''}</option>)}
          {(['A','B'] as const).map(side => {
            const id = side === 'A' ? policy : compare;
            return <optgroup label={'Bỏ sót của '+id} key={side}>
              {missedReasons.map(reason => {
                const key = `${side}-${reason}` as const;
                return <option key={key} value={key}>{id} · {reasons[reason]}{data ? ' ('+data.counts[key]+')' : ''}</option>;
              })}
            </optgroup>;
          })}
        </select>
      </label>
    </header>
    {result.isError ? <p role="alert">Chưa đối chiếu được các đợt trong ngày.
      <Button variant="ghost" onClick={() => result.refetch()}>Thử lại</Button></p> :
      !data ? <Loading label="Đang ghép cảnh báo với nhãn đầu tiên…"/> : <>
        <div className="al-counts" aria-label="Đợt có mốc báo hợp lệ">
          {(['onlyA','onlyB','both','neither'] as const).map(k => <button key={k} type="button"
            aria-pressed={filter === k} onClick={() => change(filter === k ? 'different' : k)}>
            {labels[k]} <b>{data.counts[k]}</b>
          </button>)}
        </div>
        <details className="al-miss-day" open={filter.includes('-') || undefined}>
          <summary>Vì sao bỏ sót trong ngày này?</summary>
          <p>Chọn số đợt để lọc danh sách theo nguyên nhân cuối cùng của mỗi chính sách.</p>
          <table className="al-summary">
            <thead><tr><th scope="col">Nguyên nhân</th><th scope="col">{policy}</th><th scope="col">{compare}</th></tr></thead>
            <tbody>{missedReasons.map(reason => <tr key={reason}>
              <th scope="row">{reasons[reason]}</th>
              {(['A','B'] as const).map(side => {
                const key = `${side}-${reason}` as const;
                return <td key={key}>
                  <button className="ri-link" type="button" aria-pressed={filter === key} disabled={!data.counts[key]}
                    aria-label={(side === 'A' ? policy : compare)+' · '+reasons[reason]+' · '+data.counts[key]+' đợt'}
                    onClick={() => change(filter === key ? 'different' : key)}>{data.counts[key]}</button>
                </td>;
              })}
            </tr>)}</tbody>
          </table>
        </details>
        <EarlySignals counts={data.counts} filter={filter} change={change} policy={policy} compare={compare}/>
        <DayCapacity data={data.capacity} counts={data.counts} pair={[policy, compare]} key={store+':'+date}/>
        {data.items.length ? <>
          <p className="ri-caption">{selectedTiming ? selectedTiming +
            '. Chọn mốc sớm để xem lý do xét lượt, hoặc ô hết hàng để xem nhãn.' :
            'Chọn ô giờ để mở căn cứ. “Giữ lượt” chỉ tính khi SKU không được báo kịp ở các ô sau.'}</p>
          <div className="ri-scroll"><table>
            <thead><tr><th>SKU</th><th>Ô hết hàng</th><th>{policy}</th><th>{compare}</th></tr></thead>
            <tbody>{data.items.map(item => <tr key={item.start+'-'+item.product} data-selected={scope.product === item.product}>
              <th scope="row">{item.product}</th>
              <td><button className="ri-link" aria-label={'SKU '+item.product+' · nhãn ở ô '+pad(item.start)+'h'}
                onClick={() => select(item.product, item.start)}>{pad(item.start)}h</button></td>
              {item.decisions.map(({ hour, reason }, i) => {
                const e = item.early[i], id = i ? compare : policy;
                return <td key={i}>{hour === null ? reasons[reason] : <button className="ri-link" data-reason={reason}
                  aria-label={id+' · SKU '+item.product+' · '+reasons[reason]+' ở ô '+pad(hour)+'h'}
                  onClick={() => select(item.product, hour)}><span>{pad(hour)}h</span><span>{reasons[reason]}</span></button>}
                  {timing && e && e.reason !== 'EARLY' && (
                    e.hour === null ? <span className="al-window">{reasons.NO_WINDOW}</span> :
                    e.hour === hour ? <span className="al-window">Mốc sớm</span> :
                    <button className="ri-link al-window" type="button"
                      aria-label={[id,'SKU '+item.product,'Mốc sớm '+pad(e.hour)+'h',reasons[e.reason]].join(' · ')}
                      onClick={() => select(item.product, e.hour!)}>
                      <span>Sớm · {pad(e.hour)}h</span><span>{reasons[e.reason]}</span>
                    </button>
                  )}
                </td>;
              })}
            </tr>)}</tbody>
          </table></div>
          <div className="ri-row al-pages"><span>{page*size+1}–{page*size+data.items.length} / {n} đợt</span>
            <div className="ri-pager">
              <Button aria-label="Trang đợt trước" disabled={!page} onClick={() => turn(page-1)}><ChevronLeft size={16}/></Button>
              <Button aria-label="Trang đợt sau" disabled={(page+1)*size >= n} onClick={() => turn(page+1)}><ChevronRight size={16}/></Button>
            </div>
          </div>
        </> : <p className="al-empty">Không có đợt thuộc nhóm này trong ngày.
          <Button variant="ghost" onClick={() => change('all')}>Xem mọi đợt</Button></p>}
      </>}
  </section>;
}
