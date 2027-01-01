import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, Loading } from '../ui/primitives';
import { cohortLabels, fetchAllocation, storeComparison, type AllocationResult, type Cohort } from './allocationApi';
import { amount, quantity } from './format';

const rowNames = ['Sớm tăng', 'Sớm giữ nguyên', 'Sớm giảm'];
const colNames = ['Sai giảm', 'Sai giữ nguyên', 'Sai tăng'];
const cellName = (cell: number) => rowNames[Math.floor(cell/3)] + ', ' + colNames[cell%3].toLowerCase();
const delta = (n: number) => (n > 0 ? '+' : '') + amount(n);
const size = 5;
type Props = {
  scope: AllocationResult['scope']; pin: string; visit: (store: number) => void;
};

export function AllocationStores({ scope, pin, visit }: Props) {
  const [cohort, setCohort] = useState<Cohort>('all');
  const [cell, setCell] = useState<number | null>(null);
  const [page, turn] = useState(0);
  const { date, policy, compare, modelVersion } = scope;
  const args = new URLSearchParams({ view: 'review', date, policy, compare, model: modelVersion, cohort,
    page: String(page), size: String(size), ...(cell === null ? {} : { cell: String(cell) }) }).toString() + '&' + pin;
  const { data, refetch, isError } = useQuery({
    queryKey: ['allocation','stores-review',args], enabled: scope.review,
    staleTime: 60_000, gcTime: 90_000, retry: false,
    queryFn: async ({ signal }) => {
      const x = await fetchAllocation('allocation-stores', storeComparison, args, signal);
      if (x.date !== date || x.policy !== policy || x.compare !== compare || x.cell !== cell ||
          x.cohort !== cohort || x.page !== page || x.size !== size) throw Error('REVISION_CHANGED');
      return x;
    },
  });
  if (!scope.review) return null;
  const choose = (i: number | null) => { setCell(cell === i ? null : i); turn(0); };
  return <div className="al-stores" aria-busy={!data && !isError}>
    <div className="ri-row">
      <div><b>{compare} so với {policy} · Cùng các ngày đã chấm</b>
        <p>Chọn một ô để xem cửa hàng có cùng chiều thay đổi.</p></div>
      <label>Nhóm cửa hàng
        <select value={cohort} onChange={e => { setCohort(e.target.value as Cohort); choose(null); }}>
          {Object.entries(cohortLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </label>
    </div>
    {isError ? <p role="alert">Chưa đọc được bảng so sánh. <Button onClick={() => refetch()}>Thử lại</Button></p> :
      !data ? <Loading label="Đang đọc số liệu cùng kỳ…"/> : <>
        <p className="al-store-summary">{data.stores} cửa hàng · {data.days} ngày mỗi cửa hàng ·
          {' '}{delta(data.deltaEarly)} đợt báo sớm · {delta(data.deltaFalse)} báo sai trong kỳ</p>
        {cohort === 'external' && <p>76 cửa hàng thuộc nhóm định trước, mã chia hết cho 11 và chia 13 không dư 3.
          Lịch phân bổ vẫn dùng tuần trước của chính cửa hàng.</p>}
        <div className="al-stores-grid">
          <div>
            <table className="al-matrix">
              <caption>Số cửa hàng theo thay đổi tổng lượt báo sớm và báo sai</caption>
              <thead><tr><td></td>{colNames.map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
              <tbody>{rowNames.map((name,r) => <tr key={name}>
                <th scope="row">{name}</th>
                {colNames.map((col,c) => {
                  const i = 3*r+c;
                  const n = data.counts[i];
                  return <td key={col}><button type="button" onClick={() => choose(i)} aria-pressed={i === cell}
                    aria-label={cellName(i) + ' · ' + n + ' cửa hàng'} disabled={n === 0}
                    data-trend={i === 0 ? 'gain' : i === 8 ? 'loss' : 'other'}>{quantity(n)}</button></td>;
                })}
              </tr>)}</tbody>
            </table>
            <p>Ô trên cùng bên trái có thêm báo sớm và bớt báo sai. Ô dưới cùng bên phải có ít báo sớm hơn và nhiều báo sai hơn.</p>
          </div>
          <div>
            <div className="ri-row"><b>{cell === null ? 'Tất cả' : cellName(cell)} · {data.total}</b>
              {cell !== null && <button type="button" className="ri-link" onClick={() => choose(null)}>Xóa lọc ô</button>}
            </div>
            <div className="ri-scroll">
              <table aria-label="Chênh lệch trên mỗi cửa hàng trong cả kỳ">
                <thead><tr><th>Cửa hàng</th><th>SKU</th><th>Đúng sớm</th><th>Báo sai</th></tr></thead>
                <tbody>{data.items.map(x => <tr key={x.store} data-selected={scope.store === x.store}>
                  <th scope="row"><button type="button" className="ri-link" onClick={() => visit(x.store)}
                    aria-label={'Mở cửa hàng '+x.store+' để xem chênh lệch cả kỳ'}>{x.store}</button></th>
                  <td>{x.products}</td><td>{delta(x.early)}</td><td>{delta(x.false)}</td>
                </tr>)}</tbody>
              </table>
            </div>
            <div className="ri-row al-pages"><span>{page*size+1}–{page*size+data.items.length} / {data.total} cửa hàng</span>
              <div className="ri-pager">
                <Button aria-label="Trang cửa hàng trước" disabled={!page} onClick={() => turn(page-1)}><ChevronLeft size={16}/></Button>
                <Button aria-label="Trang cửa hàng sau" disabled={(page+1)*size >= data.total} onClick={() => turn(page+1)}><ChevronRight size={16}/></Button>
              </div>
            </div>
          </div>
        </div>
        <p>Danh sách xếp theo độ lớn chênh lệch báo sớm, sau đó là báo sai. Chọn mã cửa hàng để xem những SKU làm thay đổi kết quả trong cả kỳ. Số liệu từng cửa hàng có thể dao động mạnh vì kỳ quan sát ngắn.</p>
      </>}
  </div>;
}
