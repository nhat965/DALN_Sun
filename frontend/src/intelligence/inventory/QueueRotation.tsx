import { lazy, Suspense, useId } from 'react';
import { ArrowRightLeft, ChevronDown } from 'lucide-react';
import { ErrorState, Loading } from '../../ui/primitives';
import { asDate, fmt, priorities, issueLabels, statusLabels, rotation, useInventory,
  type Listing, type Selection, type Navigate } from './contract';

const Plan = lazy(() => import('./InspectionPlan'));

export function QueueRotation({ scope, listing, mode, navigate }: {
  scope: Selection; listing: Listing; mode?: string; navigate: Navigate;
}) {
  const panel = useId();
  const compare = mode === 'sale' || mode === 'gap';
  const expanded = mode === '1' || compare;
  const query = useInventory('queue-comparison', { ...scope, budget: String(listing.budget) }, rotation, expanded);
  const report = query.data;
  const today = report?.days.at(-1);
  const swaps = report?.days.reduce((sum, day) => sum + day.changes.length, 0) ?? 0;
  const retry = () => void query.refetch();
  const open = (sku: string, channel: string) =>
    navigate({ tab: 'product', sku, channel, origin: 'queue', review: undefined }, true);

  return <section className="iv-rotation" aria-label="Luân phiên việc đồng hạng">
    <button type="button" aria-expanded={expanded} aria-controls={panel} className="iv-link"
      onClick={() => navigate({ rotation: expanded ? undefined : '1' })}>
      <ArrowRightLeft size={16}/> Thử luân phiên việc đồng hạng <ChevronDown size={16}/>
    </button>
    <div id={panel} hidden={!expanded}>
      {expanded && (query.isError ? <ErrorState error={query.error} onRetry={retry}/> :
        !report || !today ? <Loading label="Đang đối chiếu các lượt đề xuất trong tuần…"/> :
        today.due !== listing.counts.due || today.slots !== listing.proposed ?
          <ErrorState error={new Error('Sổ công việc khác với phạm vi đang mô phỏng.')} onRetry={retry}/> :
          <>
            <h3>Mô phỏng từ {asDate(report.from)} đến {asDate(report.date)} · {fmt(report.slots)} lượt</h3>
            <p>Toàn cửa hàng có {fmt(report.dueCases)} việc khác nhau đến hạn. Một việc được tính theo mã, kênh,
              đề xuất và lý do kiểm tra. Hạn mức {report.budget} lượt mỗi ngày. Các bộ lọc không đổi thứ tự chung.</p>
            <div className="iv-rotation-bars" role="status">
              {([['Mặc định', today.original], ['Luân phiên', today.proposed]] as const).map(([label, value]) =>
                <div key={label}>
                  <b>{label}</b>
                  <progress value={value.cases} max={report.dueCases || 1} aria-label={label + ' · Số việc đã được đề xuất'}/>
                  <span>{fmt(value.cases)} việc · {fmt(value.pairs)} cặp mã và kênh</span>
                </div>)}
            </div>
            <p className="iv-rotation-result">
              {swaps > 0 ? <>Thay {fmt(swaps)} lượt nhắc lại để đề xuất thêm <strong>{fmt(today.proposed.cases - today.original.cases)} việc</strong> trong kỳ.</> :
                'Hai phương án giữ cùng danh sách trong kỳ.'}
              {' '}Còn <strong>{fmt(report.dueCases - today.proposed.cases)} việc</strong> từng đến hạn nhưng chưa có lượt theo phương án luân phiên.
            </p>
            <p className="iv-note">Đây là số việc có tên trong đề xuất từ đầu tuần. Chưa có xác nhận đã kiểm tra.
              Việc bị thay có thể không được nhắc lại trước cuối tuần. Danh sách mặc định vẫn giữ nguyên.</p>
            {report.dataset === 'set-d' && (report.view && scope.index && scope.revision ?
              <section className="iv-inspection-plan" aria-label="Ưu tiên mã có bán">
                <button type="button" className="iv-link" aria-expanded={compare} aria-controls={panel+'-plan'}
                  onClick={() => navigate({ rotation: compare ? '1' : 'sale' })}>
                  So sánh ưu tiên mã có bán <ChevronDown size={16}/>
                </button>
                <div id={panel+'-plan'} hidden={!compare}>
                  {compare && <Suspense fallback={<Loading label="Đang mở phương án đối chiếu…"/>}>
                    <Plan scope={scope} list={report} mode={mode} navigate={navigate}/>
                  </Suspense>}
                </div>
              </section> : <p>Để so sánh ưu tiên mã có bán, cần lập chỉ mục công việc bằng <code>npm run retail:inventory:queue</code>.</p>)}
            <details>
              <summary>Điều kiện đổi lượt và bằng chứng</summary>
              <p>Giữ lần đầu một việc có tên trong danh sách mặc định. Chỉ đổi khi cả hai phương án đã đề xuất
                việc đó hôm qua, và mức ưu tiên, tỷ lệ bán vượt tồn, trạng thái, số tồn, số bán, ngưỡng cùng
                các dấu hiệu chưa đổi từ hôm qua.</p>
              <p>Trong những việc chưa có lượt luân phiên tuần này, chọn theo thứ tự mặc định. Hai việc cần cùng lý do,
                hành động, mức ưu tiên và tỷ lệ bán vượt tồn, kể cả trường hợp cả hai đều chưa có tỷ lệ.
                Tính lại từ thứ Hai. Nếu một việc đã được đề xuất sớm hơn, lượt đổi có thể không làm tăng tổng số việc trong kỳ.</p>
              <p>{report.version} · {report.view ? 'Dùng chỉ mục việc đến hạn' : 'Dựng trực tiếp từ lịch sử'} ·
                {' '}Đầu vào <code>{report.inputChecksum}</code> · Kết quả <code>{report.outputChecksum}</code></p>
            </details>
            <div className="iv-scroll" role="region" tabIndex={0} aria-label="So sánh lượt theo ngày trong tuần">
              <table>
                <thead><tr><th>Ngày chốt</th><th>Đến hạn</th><th>Lượt</th><th>Đổi lượt</th>
                  <th>Mặc định lũy kế</th><th>Luân phiên lũy kế</th></tr></thead>
                <tbody>{report.days.map(d => <tr key={d.date}>
                  <th>{d.date === today.date ? asDate(d.date) :
                    <button className="iv-link" onClick={() => navigate({ date: d.date, page: undefined, review: undefined }, true)}>
                      {asDate(d.date)}</button>}</th>
                  <td>{fmt(d.due)}</td><td>{d.slots}</td><td>{d.changes.length}</td>
                  <td>{d.original.cases}</td><td>{d.proposed.cases}</td>
                </tr>)}</tbody>
              </table>
            </div>
            <p>Hai cột lũy kế đếm việc khác nhau. Chọn ngày để xem lại đúng những gì đã biết khi đó.</p>
            <h3>{asDate(today.date)} · {today.changes.length ? 'Các lượt có thể đổi' : 'Không có lượt phù hợp để đổi'}</h3>
            {today.changes.length ? <>
              <p>Chọn mã để xem quyết định theo thứ tự mặc định. Số hạng tính trên toàn cửa hàng.</p>
              <div className="iv-scroll" tabIndex={0} role="region" aria-label="Các cặp đồng hạng">
                <table>
                  <thead><tr><th>Đề xuất lặp lại</th><th>Có thể thay bằng</th><th>Cùng lý do</th><th>Ưu tiên</th></tr></thead>
                  <tbody>{today.changes.map(({ repeated, added }) => <tr key={repeated.rank}>
                    {[repeated,added].map(job => <td key={job.rank}>
                      <button className="iv-link" onClick={() => open(job.productId, job.channelId)}>
                        #{job.rank} · {job.productId}{job.channelId === '-' ? '' : ' · ' + job.channelId}
                      </button>
                    </td>)}
                    <td>{issueLabels[repeated.reason] ?? statusLabels[repeated.inventoryStatus]}</td>
                    <td>{priorities[repeated.priority]}</td>
                  </tr>)}</tbody>
                </table>
              </div>
            </> : <p>{today.slots === today.due ? 'Đã đủ lượt cho các việc đến hạn hôm nay.' :
              report.days.length === 1 ? 'Cần có đề xuất của ngày trước trong cùng tuần để nhận biết việc lặp.' :
              'Chưa có cặp thỏa các điều kiện. Các việc chưa có lượt vẫn mở.'}</p>}
          </>)}
    </div>
  </section>;
}
