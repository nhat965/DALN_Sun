import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, Loading } from '../ui/primitives';
import { episodePage, fetchAllocation, missedReasons, reasons, type AllocationResult, type EpisodePosition, type EpisodeView } from './allocationApi';
import { dateLabel, pad } from './format';

type Props = {
  scope: AllocationResult['scope'];
  pin: string;
  position: EpisodePosition;
  move: (position: EpisodePosition) => void;
  select: (sku: number, hour: number) => void;
};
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
  return <section className="ri-sheet al-daily" aria-label="Đối chiếu từng đợt">
    <header className="ri-row">
      <div><h2>Đợt hết hàng trong cửa hàng</h2>
        <p className="ri-caption">Cửa hàng {store} · {dateLabel(date)} · Nhãn cả ngày, đủ {scope.products} SKU</p>
      </div>
      <label>Lọc đợt hết hàng
        <select value={filter} onChange={e => change(e.target.value as EpisodeView)}>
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
        {data.items.length ? <>
          <p className="ri-caption">Chọn ô giờ để mở căn cứ. “Giữ lượt” chỉ tính khi SKU không được báo kịp ở các ô sau.</p>
          <div className="ri-scroll"><table>
            <thead><tr><th>SKU</th><th>Ô hết hàng</th><th>{policy}</th><th>{compare}</th></tr></thead>
            <tbody>{data.items.map(item => <tr key={item.start+'-'+item.product} data-selected={scope.product === item.product}>
              <th scope="row">{item.product}</th>
              <td><button className="ri-link" aria-label={'SKU '+item.product+' · nhãn ở ô '+pad(item.start)+'h'}
                onClick={() => select(item.product, item.start)}>{pad(item.start)}h</button></td>
              {item.decisions.map(({ hour, reason }, i) =>
                <td key={i}>{hour === null ? reasons[reason] : <button className="ri-link" data-reason={reason}
                  aria-label={(i ? compare : policy)+' · SKU '+item.product+' · '+reasons[reason]+' ở ô '+pad(hour)+'h'}
                  onClick={() => select(item.product, hour)}><span>{pad(hour)}h</span><span>{reasons[reason]}</span></button>}</td>)}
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
