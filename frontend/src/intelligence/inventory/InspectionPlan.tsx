import { useQuery } from '@tanstack/react-query';
import { ErrorState, Loading } from '../../ui/primitives';
import { actionLabels, asDate, fmt, priorities, type Rotation, type Selection, type Navigate } from './contract';
import { readPlan, type InspectionPlan, type PlanJob, type Variant } from './inspectionPlanContract';

type Props = { scope: Selection; list: Rotation; mode: Variant; navigate: Navigate };
type Frame = InspectionPlan['days'][number];
const groups = { missing: 'Có bán, thiếu số tồn', negativeSales: 'Có bán, tồn âm',
  zeroSales: 'Có bán, tồn bằng 0', zeroBalances: 'Tồn 0, chưa rõ lượng bán¹' };
const stock = (v: number | null) => v === null ? 'chưa rõ' : fmt(v);
const sum = (f: Frame['pending']) => f.missing + f.negativeSales + f.zeroSales;

function Today({ data, mode, navigate }: Pick<Props,'mode'|'navigate'> & { data: InspectionPlan }) {
  const d = data.days.at(-1)!;
  const { counts, redirects, reminders } = d[mode];
  const open = (job: PlanJob, date = d.date) => navigate({ tab: 'product', sku: job.productId,
    channel: job.channelId, date, origin: 'queue', review: undefined }, true);
  const product = (job: PlanJob) => <button type="button" className="iv-link" onClick={() => open(job)}>
    #{job.rank} · {job.productId} · {job.channelId}
  </button>;
  return <>
    <div className="iv-bar">
      <h3>{asDate(d.date)} · Mô phỏng {d.slots} lượt</h3>
      <label>Ưu tiên khi đổi lượt
        <select value={mode} onChange={e => navigate({ rotation: e.target.value })}>
          <option value="sale">Thiếu số tồn, tồn âm hoặc 0</option>
          <option value="gap">Chỉ thiếu số tồn</option>
        </select>
      </label>
    </div>
    <p>Chỉ dùng tối đa {data.dailyLimit} lượt đã luân phiên. Giữ mức ưu tiên và tỷ lệ bán vượt tồn.
      Cửa hàng có {fmt(d.due)} việc đến hạn. Hạng và công việc thực tế trong danh sách vẫn giữ nguyên.</p>
    <div className="iv-plan-counts" role="status">
      <div><span>Có bán cần đối chiếu</span><b>{sum(counts)} / {sum(d.pending)}</b>
        <small>Luân phiên ban đầu có {sum(d.guarded)} lượt</small></div>
      <div><span>Kiểm tra tồn 0 bị dời</span><b>{redirects.length} lượt</b>
        <small>Có thể mất lượt trong tuần</small></div>
      <div><span>Việc khác nhau từ đầu kỳ</span><b>{fmt(counts.cases)} việc</b>
        <small>Luân phiên ban đầu có {fmt(d.guarded.cases)} việc</small></div>
    </div>
    {redirects.length > 0 ? <div className="iv-plan-rows" role="group" aria-label="Lượt đối chiếu có thể thay">
      {redirects.map(({ repeated, source, displaced, alternative, target }) => <div key={repeated.rank}>
        <div><span>Thêm vào lượt {repeated.rank} · {actionLabels[target.action]}</span>
          {product(target)}<p>Bán {fmt(target.sales)} · Tồn {stock(target.onHand)}</p></div>
        <div><span>Dời kiểm tra tồn bằng 0</span>
          {product(displaced)}<p>Cùng khoảng tồn từ {asDate(alternative.effectiveFrom)}</p></div>
        <details>
          <summary>Vì sao có thể đổi lượt {repeated.rank}?</summary>
          <p>Cả ba mã cùng mức ưu tiên <b>{priorities[target.priority]}</b> và
            {' '}{target.shortfallShare === null ? 'đều chưa có tỷ lệ bán vượt tồn' :
              'cùng tỷ lệ bán vượt tồn ' + fmt(100*target.shortfallShare) + '%'}. Kiểm tra hai ngày liền của từng mã tồn 0,
            chưa thấy giao dịch và mỗi mã giữ nguyên khoảng tồn. Bản ghi gốc lặp lại trong danh sách mặc định.</p>
          {product(repeated)}
          <p>Lượt gốc · {source.record} từ {asDate(source.effectiveFrom)}<br/>
            Lượt luân phiên bị dời · {alternative.record} từ {asDate(alternative.effectiveFrom)}</p>
        </details>
      </div>)}
    </div> : <p className="iv-rotation-result">Không có lượt phù hợp để đổi thêm tại ngày này. Giữ nguyên phương án luân phiên.</p>}
    {reminders.omitted > 0 && <div className="iv-plan-reminders">
      <b>{reminders.omitted} việc có bán đã từng được đề xuất tuần này, hôm nay chưa có lượt</b>
      <p>{reminders.changed} việc có số bán hoặc số tồn khác lần đề xuất gần nhất.
        {' '}{reminders.lowerNegative > 0 && <strong>{reminders.lowerNegative} việc có số tồn âm hơn.</strong>}
        {' '}Cùng mã, kênh, hành động và lý do có thể được tính là cùng việc dù số đã đổi. Cần xem lại bằng chứng.</p>
      {reminders.examples.map(({ before, current }) => <div key={current.rank}>
        {product(current)}
        <button type="button" className="iv-link" onClick={() => open(current,before.date)}>
          Xem {asDate(before.date)} · #{before.rank}</button>
        <p>{before.onHand === current.onHand ? 'Tồn ' + stock(before.onHand) + ' ở cả hai mốc' :
          'Tồn từ ' + stock(before.onHand) + ' đến ' + stock(current.onHand)} · {before.sales === current.sales ?
          'Cùng bán ' + stock(current.sales) : 'Bán từ ' + stock(before.sales) + ' đến ' + stock(current.sales)}</p>
      </div>)}
      {reminders.examples.length < reminders.changed && <small>Hiển thị bốn việc đầu theo thứ tự gốc.</small>}
    </div>}
    <details>
      <summary>Số lượt theo lý do và từng ngày</summary>
      <div className="iv-scroll" tabIndex={0} role="region" aria-label="Đối chiếu số lượt trong ngày">
        <table><thead><tr><th>Lý do tại {asDate(d.date)}</th><th>Đến hạn</th><th>Mặc định</th>
          <th>Luân phiên</th><th>Ưu tiên có bán</th></tr></thead>
          <tbody>{(Object.keys(groups) as (keyof typeof groups)[]).map(k => <tr key={k}>
            <th scope="row">{groups[k]}</th><td>{d.pending[k]}</td><td>{d.original[k]}</td><td>{d.guarded[k]}</td><td>{counts[k]}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>¹ Chỉ đếm tồn bằng 0 khi không có dấu hiệu khác và chưa có lượng bán. Các lý do ngoài bốn nhóm không hiển thị trong bảng.</p>
      <div className="iv-scroll" tabIndex={0} role="region" aria-label="Lượt của ba nhóm có bán">
        <table><thead><tr><th>Ba nhóm có bán</th><th>Đến hạn</th><th>Luân phiên</th><th>Ưu tiên có bán</th><th>Trong đó thiếu số tồn</th></tr></thead>
          <tbody>{data.days.map(f => <tr key={f.date}>
            <th scope="row">{asDate(f.date)}</th><td>{sum(f.pending)}</td><td>{sum(f.guarded)}</td>
            <td>{sum(f[mode].counts)}</td><td>{f[mode].counts.missing}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>Chọn ngày ở bảng luân phiên để xem chi tiết tại mốc đó. Đếm theo lần đề xuất, chưa có xác nhận đã kiểm tra.</p>
    </details>
    <details>
      <summary>Giới hạn và nguồn mô phỏng</summary>
      <p>Hằng ngày chỉ cân nhắc mã có bán chưa được đề xuất theo phương án đang xem từ thứ Hai.
        Một số lượt kiểm đếm có thể bị dời dù kệ thực sự trống. Thiếu số tồn cần kiểm tra dữ liệu trước.
        Mọi lượt đổi chỉ dùng để so sánh. Không phân công hay đóng việc.</p>
      <p>{data.store} · {data.version} · {asDate(data.from)} đến {asDate(data.date)}<br/>
        Chỉ mục công việc <code>{data.queue}</code><br/>
        Đầu vào <code>{data.inputChecksum}</code><br/>
        Kết quả <code>{data.outputChecksum}</code></p>
    </details>
  </>;
}

export default function Plan({ scope, list, mode, navigate }: Props) {
  const query = useQuery({ queryKey: ['inventory-v1','inspection-plan',list.outputChecksum,list.view,scope.revision],
    retry: false, gcTime: 0, queryFn: ({ signal }) => readPlan(scope,list,signal) });
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()}/>;
  if (!query.data) return <Loading label="Đang kiểm tra lượt luân phiên và khoảng tồn…"/>;
  return <Today data={query.data} mode={mode} navigate={navigate}/>;
}
