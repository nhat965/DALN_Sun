import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, Loading } from '../ui/primitives';
import { changePage, fetchAllocation, reasons, type AllocationResult, type Change, type ChangePage } from './allocationApi';
import { dateLabel, pad } from './format';

const size = 5;
const labels = { earlyGain: 'Thêm báo sớm', earlyLoss: 'Mất báo sớm', falseSaved: 'Bớt báo sai', falseAdded: 'Thêm báo sai' };
const kinds = Object.keys(labels) as ChangePage['kind'][];
const signed = (n: number) => (n > 0 ? '+' : '') + n;
type Props = {
  scope: AllocationResult['scope']; pin: string; position: ChangePage;
  move: (position: ChangePage) => void; select: (item: Change) => void;
};

export function AllocationChanges({ scope, pin, position, move, select }: Props) {
  const { store, date, policy, compare, modelVersion } = scope;
  const { kind, page } = position;
  const args = new URLSearchParams({ view: 'review', store: String(store), date, policy, compare, model: modelVersion,
    kind, page: String(page), size: String(size) }).toString() + '&' + pin;
  const { data, refetch, isError } = useQuery({
    queryKey: ['allocation', 'changes', args], enabled: scope.review, retry: false, staleTime: 60_000, gcTime: 90_000,
    queryFn: async ({ signal }) => {
      const x = await fetchAllocation('allocation-changes', changePage, args, signal);
      if (x.store !== store || x.date !== date || x.policy !== policy || x.compare !== compare ||
          x.page !== page || x.size !== size || x.kind !== kind) throw Error('REVISION_CHANGED');
      return x;
    },
  });
  if (!scope.review) return null;
  if (isError) return <p role="alert">Chưa xác minh được chênh lệch. <Button onClick={() => refetch()}>Thử lại</Button></p>;
  if (!data) return <Loading label="Đang đối chiếu các lượt của cửa hàng…"/>;
  const { counts: c, items } = data;
  const early = kind === 'earlyGain' || kind === 'earlyLoss';
  const [issuer, other] = kind === 'earlyGain' || kind === 'falseAdded' ? [compare,policy] : [policy,compare];
  const n = c[kind];
  return <section className="ri-sheet al-changes" aria-label="Chênh lệch tại cửa hàng">
    <header className="ri-row">
      <h2>Cửa hàng {store} · {compare} so với {policy}</h2>
      <span>{data.group === 'retrospective' ? '06–19/06/2024' : '02–22/05/2024'} · {data.days} ngày</span>
    </header>
    <p className="al-compare-false">Báo sớm <b>{c.earlyGain} − {c.earlyLoss} = {signed(c.earlyGain - c.earlyLoss)}</b> đợt
      {' · '}Báo sai <b>{c.falseAdded} − {c.falseSaved} = {signed(c.falseAdded - c.falseSaved)}</b> lượt</p>
    <div className="al-counts" role="group" aria-label="Loại chênh lệch">
      {kinds.map(k => <button type="button" key={k} aria-pressed={kind === k}
        onClick={() => move({ kind: k, page: 0 })}>{labels[k]} <b>{c[k]}</b></button>)}
    </div>
    <p className="ri-caption">{early ?
      issuer+' báo sớm. Với cùng đợt đó, '+other+' báo sát giờ hoặc bỏ lỡ.' :
      issuer+' báo sai. '+other+' không cấp lượt cho cùng SKU ở ô đó. Một SKU có thể được báo lại ở ô khác.'}
      {' '}Chọn một dòng để mở đúng ô cấp lượt.</p>
    {n > 0 ? <>
      <div className="al-check-grid al-check-head" aria-hidden="true">
        <span>Ngày · Sản phẩm</span><span>{issuer} cấp lượt</span><span>{other} cùng ô</span>
        <span>{early ? 'Kết quả của '+other : 'Đối chiếu ba ô sau'}</span>
      </div>
      {items.map(x => <button key={[x.date,x.product,x.hour].join('.')} type="button" className="al-check-grid al-check-row"
        aria-pressed={x.date === date && x.product === scope.product && x.hour === scope.hour} onClick={() => select(x)}>
        <span><b>SKU {x.product}</b><small>{dateLabel(x.date)}</small></span>
        <span><em>{issuer} · </em>Lượt {x.used} · {pad(x.hour)}h</span>
        <span><em>{other} · </em>{reasons[x.otherReason]}</span>
        <span data-status={early ? 'EARLY' : 'FALSE'}>{early ?
          <><b>{other} {x.nearHour ? 'báo sát ở ô '+pad(x.nearHour)+'h' : 'bỏ lỡ'}</b>
            {x.onset !== null && <small>Hết ở ô {pad(x.onset)}h</small>}</> :
          <><b>{issuer} báo sai</b><small>Không hết ở ô {pad(x.hour+1)}–{pad(x.hour+3)}h</small></>}</span>
      </button>)}
      <div className="ri-row al-pages">
        <span>{page*size + 1}–{page*size + items.length} / {n} {early ? 'đợt' : 'lượt'}</span>
        <div className="ri-pager">
          <Button aria-label="Trang chênh lệch trước" disabled={!page} onClick={() => move({ kind, page: page-1 })}><ChevronLeft size={16}/></Button>
          <Button aria-label="Trang chênh lệch sau" disabled={(page+1)*size >= n} onClick={() => move({ kind, page: page+1 })}><ChevronRight size={16}/></Button>
        </div>
      </div>
    </> : <p role="status" className="al-empty">Không có trường hợp này trong kỳ.</p>}
  </section>;
}
