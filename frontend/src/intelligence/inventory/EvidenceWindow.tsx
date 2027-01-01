import { useState } from 'react';
import { FileSearch } from 'lucide-react';
import { ErrorState, Loading } from '../../ui/primitives';
import { Filter } from './Catalog';
import { PublicationCheck } from './PublicationCheck';
import { asDate, evidence, fmt, qualityLabels, statusLabels, useInventory,
  type Detail, type Navigate, type Selection } from './contract';

const kinds: Record<string, string> = {
  InventorySnapshot: 'Tồn', Sales: 'Bán', Return: 'Trả hàng', NetUnits: 'Lượng ròng chưa tách',
  Promotion: 'Khuyến mại', Availability: 'Khả dụng',
};

export function EvidenceWindow({ data, selection, navigate }: { data: Detail; selection: Selection; navigate: Navigate }) {
  const { state: s, decision, workItem } = data;
  const [open, setOpen] = useState(false);
  const [day, selectDay] = useState(s.businessDate);
  const q = useInventory('evidence', { ...selection, channel: s.channelId }, evidence, open);
  const trace = q.data;
  const point = trace?.periods.find(p => p.day === day);
  const matches = trace?.checksum === s.checksum && trace.windowDigest === s.windowDigest &&
    trace.stale?.snapshot === data.stale?.snapshot && trace.stale?.ageDays === data.stale?.ageDays &&
    trace.stale?.prior.checksum === data.stale?.prior.checksum && trace.stale?.prior.snapshot === data.stale?.prior.snapshot &&
    trace.periods[0].day === s.windowStart && trace.periods.length === s.forecast.periods;
  return <details className="iv-panel" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><FileSearch size={17}/> Bằng chứng và nguồn gốc</summary>
    {open && <>
      <p>{qualityLabels[s.sourceQuality]} · Mốc tồn gần nhất {s.lastObservation ? asDate(s.lastObservation) : 'chưa có'} ·
        {s.timePrecision === 'DAY' ? ' Theo ngày' : ' Theo tuần'}</p>
      <p>Từ {asDate(s.windowStart)} đến {asDate(s.businessDate)}. Giả định có dữ liệu khi chốt kỳ.
        Nguồn không xác nhận múi giờ, thời điểm nhận thực tế hay số tồn trên kệ.</p>
      {q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()}/> :
        !trace ? <Loading label="Đang đối chiếu bằng chứng các kỳ…"/> :
          !matches || !point ? <ErrorState error={new Error('Bằng chứng và số dư khác phiên bản. Hãy mở lại nguồn.')}
            onRetry={() => void q.refetch()}/> : <>
            <div className="iv-fields">
              <Filter label="Kỳ cần đối chiếu" value={day} values={Object.fromEntries([...trace.periods].reverse()
                .map(p => [p.day, asDate(p.day) + ' · ' + statusLabels[p.status]]))} onChange={selectDay}/>
            </div>
            <p role="status">Tồn {fmt(point.stock)} · Bán {fmt(point.sales)} · {point.sources.length} quan sát</p>
            {day !== s.businessDate && <>
              <p>Trạng thái ngày {asDate(day)} dùng dữ liệu từ {asDate(point.windowStart)}.</p>
              <button className="iv-link" onClick={() => navigate({ date: day, tab: 'replay', review: undefined }, true)}>
                Xem quyết định ngày {asDate(day)}</button>
              <details><summary>Đối chiếu trạng thái của kỳ này</summary>
                <p>Trạng thái <code>{point.checksum}</code></p><p>Các kỳ đã dùng <code>{point.windowDigest}</code></p>
              </details>
            </>}
            {point.sources.map(r => <div className="iv-anomaly" key={r.checksum}>
              <b>{kinds[r.kind] ?? r.kind} · {r.quantityUnit === 'flag' && r.quantity !== null ? (r.quantity === 1 ? 'Có' : 'Không') : fmt(r.quantity)}</b>
              {r.quantityUnit === 'reported-stock-unit' && <span> · Đơn vị tồn theo nguồn, chưa xác nhận quy đổi sang đơn vị bán</span>}
              {r.quantityUnit === 'selling-unit' && <span> · Đơn vị bán</span>}
              {r.valueStatus !== 'OBSERVED' && <span> · Chưa có số xác minh</span>}
              <p>{r.sourceRecordReference} · Hiệu lực từ {asDate(r.effectiveFrom)} · Chốt {asDate(r.availableAt)}</p>
              <details><summary>Định danh và mã kiểm tra</summary>
                <p>Quan sát <code>{r.observationId}</code></p><p>SHA-256 quan sát <code>{r.checksum}</code></p>
                <p>SHA-256 tệp <code>{trace.files[r.sourceRecordReference.split('#')[0]]}</code></p>
              </details>
            </div>)}
            {!point.sources.length && <p>Không có quan sát trong kỳ. Không thể suy ra lượng bán hay tồn kho bằng 0.</p>}
            {trace.stale && day === s.businessDate && <div className="iv-anomaly">
              <b>Bằng chứng về tuổi dữ liệu · {fmt(trace.stale.ageDays)} ngày</b>
              <p>{trace.stale.prior.sourceRecordReference} · Ngày {asDate(trace.stale.prior.day)}.
                Chỉ dùng để xác định lần ghi cuối. Không điền bù số tồn.</p>
              <details><summary>Đối chiếu lần ghi cuối</summary>
                <p>Quan sát <code>{trace.stale.prior.observationId}</code></p>
                <p>SHA-256 quan sát <code>{trace.stale.prior.checksum}</code></p>
                <p>SHA-256 tệp <code>{trace.stale.prior.fileSha256}</code></p>
                <p>Trạng thái tại lần ghi cuối <code>{trace.stale.prior.snapshot}</code></p>
              </details>
            </div>}
            {data.mode === 'POST_REVIEW' && ['set-c', 'set-d'].includes(s.datasetId) && !!point.sources.length &&
              <PublicationCheck revision={s.sourceRevision} files={trace.files}
                references={point.sources.map(r => r.sourceRecordReference)}/>}
          </>}
      <p>Phiên bản nguồn <code>{s.sourceRevision}</code></p>
      <p>Trạng thái <code>{s.checksum}</code></p>
      <p>Các kỳ đã dùng <code>{s.windowDigest}</code></p><p>Dự báo <code>{s.forecast.modelVersion}</code></p>
      {decision && <p>Nhóm kiểm tra <code>{decision.caseReference}</code></p>}
      {workItem && <p>Mã việc <code>{workItem.workItemId}</code></p>}
    </>}
  </details>;
}
