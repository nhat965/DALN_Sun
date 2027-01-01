import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { ArrowLeft, ChevronLeft, ChevronRight, Pause, Play, Search, Timer } from 'lucide-react';
import { Button, Empty, ErrorState, Loading, Status } from '../../ui/primitives';
import { Filter } from './Catalog';
import { InventoryPlot } from './InventoryPlot';
import { actionLabels, asDate, fmt, statusLabels, type Navigate, type Query } from './contract';
import { drivers, request, useMinutes, type MinuteCatalog, type MinuteFrame } from './intradayContract';
import { ReminderComparison } from './ReminderComparison';
import { MorningReview } from './MorningReview';
import { isTransfer, transferDates } from './intradayCalendar';

type Props = { params: Query; navigate: Navigate };
type Lookup = z.infer<typeof request>;
const reset = { twReview: undefined, twPage: undefined, twQ: undefined, twFilter: undefined, twStore: undefined };
const initial = { ...reset, twDate: undefined, twStep: undefined, twStride: undefined, twSku: undefined };
const balances = { all: 'Tất cả', positive: 'Số dư dương', zero: 'Bằng 0', missing: 'Thiếu bản ghi' };
const kinds = { 'MASK-A': 'Khẩu trang người lớn', 'MASK-C': 'Khẩu trang trẻ em' };
const sessions = { '2020-03-23': '23/03/2020 · Huấn luyện', '2020-03-28': '28/03/2020 · Đánh giá ban đầu',
  ...Object.fromEntries(transferDates.map(day => [day, asDate(day) + ' · Kiểm tra bổ sung'])) };
const clock = (iso: string) => new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(11, 19);
const signal = (v: number | null) => v === null ? 'Chưa rõ' : fmt(v) + ' chiếc';
const percent = (v: number) => fmt(v * 100, 2) + '%';
const compare = {
  SAME: 'Hai cách đọc cho cùng số dư.', DIFFERENT_POSITIVE: 'Cả hai cùng báo còn hàng, số lượng khác nhau.',
  FALSE_POSITIVE_BALANCE: 'Giữ bản cũ sẽ báo còn hàng khi bản hiện tại đã về 0.',
  FALSE_ZERO: 'Giữ bản cũ sẽ báo 0 khi bản hiện tại đã có hàng.',
  UNKNOWN: 'Thiếu số dư để đối chiếu hai cách đọc.',
};

function Forecast({ frame }: { frame: MinuteFrame }) {
  const { score, scoreStatus, decision } = frame;
  const ranked = score?.explanation?.features.slice().sort((a,b) => Math.abs(b.effect) - Math.abs(a.effect));
  return <section className="iv-panel iv-minute-risk">
    <h2>Nguy cơ số dư bằng 0 sau 5 bản tin</h2>
    {score ? <>
      <div className="iv-pair"><span>LightGBM · Thử nghiệm</span><b>{percent(score.risk)}</b></div>
      <div className="iv-pair"><span>Nhóm cùng loại và mức tồn</span><b>{percent(score.baseline)}</b></div>
      <div className="iv-pair"><span>Thứ hạng theo điểm</span><b>{fmt(score.position)} / {fmt(score.total)}</b></div>
      <p>Chọn {fmt(score.budget)} lượt đầu trong tất cả cặp cơ sở và loại hàng có số dư dương.
        Học trên buổi {asDate(score.cutoff.slice(0,10))}. Điểm chưa được xác nhận cho vận hành.</p>
      {ranked && score.explanation && <>
        <p>Yếu tố ảnh hưởng mạnh nhất là {drivers[ranked[0].key].toLowerCase()} ({fmt(ranked[0].value)}).
          Yếu tố này {ranked[0].effect > 0 ? 'làm tăng' : 'làm giảm'} điểm so với mốc tham chiếu của mô hình.</p>
        <details><summary>Giải thích điểm bằng TreeSHAP</summary>
          <p>Cộng từng đóng góp vào giá trị gốc {fmt(score.explanation.baseline, 4)} theo đơn vị log odds.
            Dấu dương làm tăng điểm. Đây là giải thích dự báo, chưa xác định nguyên nhân thay đổi tồn.</p>
          <div className="iv-scroll"><table>
            <thead><tr><th>Yếu tố</th><th>Giá trị</th><th>Đóng góp</th></tr></thead>
            <tbody>{ranked.map(r => <tr key={r.key}><th>{drivers[r.key]}</th>
              <td>{fmt(r.value)}</td><td>{fmt(r.effect, 4)}</td></tr>)}</tbody>
          </table></div>
        </details>
      </>}
    </> : <p>{frame.scoreChanged ? 'Điểm dự báo và danh sách kiểm tra cần cùng phiên bản. Hãy đọc lại bảng điểm.' :
      scoreStatus === 'TRAINING_WINDOW' ? 'Buổi này dùng để học. Chọn một buổi muộn hơn để xem dự báo.' :
      scoreStatus === 'UNAVAILABLE' && isTransfer(frame.date) ? 'Cần bảng điểm đúng buổi. Dựng lại bằng npm run retail:inventory:transfer -- build.' :
      scoreStatus === 'UNAVAILABLE' ? 'Thiếu điểm phù hợp. Có thể dựng lại bằng npm run retail:inventory:intraday -- study.' :
        'Chỉ dự báo khi bản tin hiện tại có số dư dương.'}</p>}
    {decision ? <div className="iv-suggest">
      <h3>{actionLabels[decision.action]}</h3>
      <p>{decision.explanation} {decision.recommendation}</p><small>Công việc đang mở · Chưa phân công</small>
    </div> : <p>Chưa đề xuất việc kiểm tra tại mốc này.</p>}
  </section>;
}

function Polling({ frame, pick }: { frame: MinuteFrame; pick: (stride: string) => void }) {
  const s = frame.scenario;
  return <section className="iv-panel" aria-label="Mô phỏng nhịp đọc">
    <div className="iv-bar"><h2>Nếu đọc bản tin thưa hơn</h2><Status>Mô phỏng</Status></div>
    <div className="iv-grid iv-anomaly">
      <div><Filter label="Nhịp đọc" value={String(s.configuration.stride)} onChange={pick} values={{
        '1': 'Mọi bản tin', '5': 'Cứ 5 bản · khoảng 10 phút', '15': 'Cứ 15 bản · khoảng 30 phút', '30': 'Cứ 30 bản · khoảng 60 phút',
      }}/>
        <p>Tính từ bản đầu buổi. Lần đọc gần nhất lúc {clock(s.readAt)}, dữ liệu nguồn lúc {clock(s.sourceAt)}.
          Tuổi dữ liệu tại mốc chọn là {fmt(s.ageSeconds)} giây.</p>
        <p><strong>{compare[s.comparison]}</strong></p>
      </div>
      <div><div className="iv-pair"><span>Bản tin hiện tại</span><b>{signal(frame.state.onHand)}</b></div>
        <div className="iv-pair"><span>Giữ bản đọc gần nhất</span><b>{signal(s.carried)}</b></div>
        <div className="iv-pair"><span>Ngừng dùng sau 300 giây</span><b>{signal(s.guarded)}</b></div>
        <p>Giới hạn 300 giây là giả định. Thử nhịp đọc giữ nguyên số dư quan sát.</p>
      </div>
    </div>
  </section>;
}

function Evidence({ frame }: { frame: MinuteFrame }) {
  const { state, observations, score, workItem, scenario } = frame;
  return <details className="iv-panel">
    <summary>Đối chiếu bản tin và nguồn bằng chứng</summary>
    <p>Giờ Đài Bắc (UTC+8) theo giả định. Dùng giờ lưu bản tin làm thời điểm biết gần đúng.
      Chỉ liệt kê bản ghi gốc, loại lần đăng lại cùng nội dung. Dòng tính từ 1 sau tiêu đề.</p>
    <div className="iv-scroll"><table><thead><tr><th>Giờ nguồn</th><th>Lưu lần đầu</th><th>Chiếc</th><th>Dòng nguồn</th></tr></thead>
      <tbody>{observations.slice().reverse().map(o => <tr key={o.eventTime}><td>{clock(o.eventTime)}</td>
        <td>{clock(o.availableAt)}</td><td>{fmt(o.quantity)}</td><td>{o.sourceRecordReference}</td></tr>)}</tbody>
    </table></div>
    <p>Phiên bản lưu <code>{state.publication}</code></p>
    <p>Tệp nguồn <code>{state.publicationFileSha256}</code></p>
    <p>Trạng thái <code>{state.checksum}</code></p>
    {score && <p>Mô hình <code>{score.model}</code></p>}
    {workItem && <p>Công việc <code>{workItem.workItemId}</code></p>}
    <p>Đầu vào mô phỏng <code>{scenario.inputChecksum}</code></p>
    <p>Kết quả mô phỏng <code>{scenario.outputChecksum}</code></p>
  </details>;
}

function Watch({ now, store, sku, pick, pause }: { now: MinuteCatalog; store?: string; sku: string;
  pick: (twStore: string, twSku: string) => void; pause: () => void }) {
  const [recent, setRecent] = useState(false);
  const [page, setPage] = useState(0);
  const [compare, setCompare] = useState(false);
  const watch = now.data.watch;
  if (!watch) return null;
  const rows = watch.items.filter(r => !recent || r.previous === null);
  const start = page*6;
  return <details className="iv-minute-watch" onToggle={event => {
    if (event.currentTarget.open) pause();
    else setCompare(false);
  }}>
    <summary>Danh sách kiểm tra · {watch.budget} lượt, {watch.repeats} lượt đã từng xuất hiện trong 5 bản trước</summary>
    <button className="iv-link" aria-expanded={compare} onClick={() => setCompare(!compare)}>
      {compare ? 'Trở lại danh sách gốc' : 'So sánh cách nhắc lại'}
    </button>
    {compare ? <ReminderComparison now={now} sku={sku} store={store} pick={pick}/> : <>
    <p>Xếp theo điểm cho cả hai loại hàng trong {fmt(watch.total)} cặp có số dư dương tại mốc chọn.
      Lọc danh sách chỉ thay đổi cách xem. Các lượt chưa xác nhận thực hiện.</p>
    <label className="iv-check"><input type="checkbox" checked={recent}
      onChange={e => { setRecent(e.target.checked); setPage(0); }}/>Ẩn cặp đã xuất hiện trong 5 bản trước</label>
    <div className="iv-minute-picks">{rows.slice(start, start+6).map(row =>
      <button key={row.position} aria-pressed={row.store === store && row.sku === sku}
        onClick={() => pick(row.store, row.sku)}>
        <b>#{row.position} · {percent(row.risk)}</b>
        <small>{row.store}</small>
        {row.sku} · {signal(row.remaining)}
        {row.previous !== null && <small>Đã xuất hiện ở bản {row.previous+1}</small>}
      </button>)}</div>
    <div className="iv-actions">
      <Button aria-label="Trang xếp hạng trước" disabled={page === 0} onClick={() => setPage(page-1)}><ChevronLeft size={16}/></Button>
      <span role="status">{rows.length ? (start+1) + '–' + Math.min(rows.length,start+6) + ' / ' + rows.length : 'Không còn lượt sau lọc'}</span>
      <Button aria-label="Trang xếp hạng tiếp" disabled={start+6 >= rows.length} onClick={() => setPage(page+1)}><ChevronRight size={16}/></Button>
    </div>
    </>}
  </details>;
}

function Report({ frame, now, change, seek, refresh }: { frame: MinuteFrame; now: MinuteCatalog;
  change: (q: Query) => void; seek: (step: number) => void; refresh: () => void }) {
  const { state, review, timeline, score } = frame;
  const delta = state.ledger.observedDelta;
  const m = state.inventoryStatus;
  return <>
    {review && <section className="iv-panel iv-warning" aria-label="Hậu kiểm bản tin">
      <h2>Hậu kiểm · Bản tin thứ năm sau mốc chọn</h2>
      <p>{review.status === 'OBSERVED' ? clock(review.asOf) + ' · Số dư công bố ' + signal(review.onHand) + '.' :
        review.status === 'MISSING' ? 'Không có bản ghi của cơ sở ở bản tin cần đối chiếu.' :
          'Chưa đủ năm bản tin tiếp theo trong buổi.'}</p>
      {score && review.status === 'OBSERVED' && <p>{score.position <= score.budget ?
        review.onHand === 0 ? 'Báo trước đúng ở mốc đánh giá.' : 'Báo sai ở mốc đánh giá dù thuộc nhóm điểm cao nhất.' :
        review.onHand === 0 ? 'Bỏ lỡ trường hợp về 0 ở mốc đánh giá.' : 'Không phát cảnh báo và số dư vẫn dương.'}</p>}
      <MorningReview key={state.checksum} now={now} frame={frame} seek={seek} refresh={refresh}/>
    </section>}
    <div className="iv-duo">
      <section className="iv-panel" aria-label="Số dư của cơ sở">
        <div className="iv-bar"><h2>{frame.store} · {frame.sku}</h2>
          <Status tone={state.onHand === 0 ? 'warning' : 'neutral'}>{statusLabels[m]}</Status></div>
        <div className="iv-minute-main"><strong>{signal(state.onHand)}</strong>
          {state.onHand === null ? <div>{state.repeatedPublication
            ? 'Bản tin đăng lại vẫn thiếu dòng của cơ sở' : 'Không có dòng của cơ sở trong bản tin này'}
            <small>Chưa thể tính thay đổi số dư</small></div> :
            <div>{state.repeatedPublication ? 'Đăng lại cùng số liệu' : delta === null ? 'Thiếu cặp số dư liền nhau' :
              delta === 0 ? 'Không đổi' : (delta > 0 ? 'Tăng ' : 'Giảm ') + fmt(Math.abs(delta)) + ' chiếc'}
              <small>So với lần cập nhật nguồn trước đó</small></div>}
        </div>
        <p>{state.onHand === null ? 'Lần gần nhất có số liệu lúc ' + clock(state.lastObservation) +
          ' là ' + signal(state.lastReported) + '. Không dùng làm tồn hiện tại.' :
          'Nguồn ghi lúc ' + clock(frame.instant) + ', lưu lúc ' + clock(frame.asOf) + '.'}
          {' '}Tuổi số liệu {fmt(state.ageSeconds)} giây.</p>
        <InventoryPlot days={timeline.map(r => clock(r.at))} timeOfDay unit="Chiếc · Giờ Đài Bắc"
          label="Số dư theo từng bản tin đến thời điểm phát lại"
          series={[{ name: 'Số dư công bố', values: timeline.map(r => r.remaining), color: 'traffic' }]}/>
        <p>Không có dòng bán hay phiếu nhập để xác định nguyên nhân biến động. Khoảng trống là thiếu bản ghi.</p>
      </section>
      <Forecast frame={frame}/>
    </div>
    <Polling frame={frame} pick={twStride => change({ twStride })}/>
    <Evidence frame={frame}/>
  </>;
}

function MinuteSelection({ q, navigate }: { q: Lookup; navigate: Navigate }) {
  const { list, detail, store } = useMinutes(q);
  const catalog = list.data?.data;
  const frame = detail.data?.data;
  const step = Number(q.step);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState('1');
  const slider = useRef<HTMLInputElement>(null);
  const move = (next: Query) => {
    setRunning(false);
    navigate({ twStore: store, twReview: undefined, ...next });
  };
  const seek = (n: number) => move({ twStep: String(n) });
  const search = (twQ: string) => move({ twQ, twPage: undefined, twStore: undefined });
  const turn = (n: number) => move({ twPage: String(n), twStore: undefined });
  useEffect(() => {
    if (!running) return;
    if (step === 60 || list.isError || detail.isError || q.review === '1') { setRunning(false); return; }
    if (!frame || list.isFetching || detail.isFetching) return;
    const timer = window.setTimeout(() => navigate({ twStep: String(step+1), twStore: frame.store, twReview: undefined }), 1500/Number(speed));
    return () => window.clearTimeout(timer);
  }, [running, step, speed, q.review, frame, list.isError, detail.isError, list.isFetching, detail.isFetching, navigate]);
  const example = (twStore: string, twStep: string) => move({ ...reset, twStore, twStep, twSku: 'MASK-A', twDate: '2020-03-28' });
  return <>
    <section className="iv-panel iv-minute-controls">
      <div className="iv-bar"><h2><Timer size={18}/> Số dư theo phút</h2>
        <b>{catalog ? clock(catalog.asOf) + ' · Đài Bắc' : 'Đang đọc…'}</b></div>
      <p>Khẩu trang phân phối theo hạn mức tại Đài Loan. Số dư do nguồn công bố, chưa kiểm đếm tại kệ.</p>
      <div className="iv-fields iv-anomaly">
        <Filter label="Buổi công bố" value={q.date} values={sessions}
          onChange={twDate => move({ ...reset, twDate })}/>
        <Filter label="Loại hàng" value={q.sku} values={kinds} onChange={twSku => move({ twSku })}/>
        <label>Bản tin {step+1} / 61<input ref={slider} type="range" min="0" max="60" step="1" value={step}
          aria-valuetext={'Bản tin ' + (step+1)} onChange={e => seek(e.target.valueAsNumber)}/></label>
      </div>
      <div className="iv-actions">
        <Button aria-label="Bản tin trước" disabled={step === 0} onClick={() => seek(step-1)}><ChevronLeft size={18}/></Button>
        <Button disabled={!running && (step === 60 || !frame || !!frame.review || detail.isError)}
          onClick={() => setRunning(!running)}>{running ? <><Pause size={16}/> Tạm dừng</> : <><Play size={16}/> Phát bản tin</>}</Button>
        <Button aria-label="Bản tin tiếp" disabled={step === 60} onClick={() => seek(step+1)}><ChevronRight size={18}/></Button>
        <Filter label="Tốc độ" value={speed} onChange={setSpeed} values={{ '0.5': '0,5×', '1': '1×', '2': '2×', '4': '4×' }}/>
        <label className="iv-check"><input type="checkbox" checked={q.review === '1'} disabled={!store}
          onChange={e => move({ twReview: e.target.checked ? '1' : undefined })}/>Hậu kiểm sau 5 bản tin</label>
      </div>
      {list.isError || detail.isError ? null : frame?.scoreChanged ? <div className="iv-warning" role="status">
        <p>Bảng điểm đã thay đổi. Vẫn xem được số dư, tạm ẩn xếp hạng và cảnh báo dự báo.</p>
        <Button onClick={() => { setRunning(false); void list.refetch(); }}>Đọc lại bảng điểm</Button>
      </div> : catalog?.watch && list.data && <Watch key={catalog.asOf + catalog.scoreIndex} now={list.data} store={store} sku={q.sku} pause={() => setRunning(false)}
        pick={(twStore, twSku) => move({ ...reset, twStore, twSku })}/>}
      <details onToggle={event => { if (event.currentTarget.open) setRunning(false); }}>
        <summary>Chọn cơ sở khác hoặc mở tình huống</summary>
        <div className="iv-actions">
          <button className="iv-link" onClick={() => example('TW-DB85B762D3F7DA', '41')}>Bản 42 · Cơ sở DB85</button>
          <button className="iv-link" onClick={() => example('TW-C338900CB09965', '17')}>Bản 18 · Cơ sở C338</button>
          <button className="iv-link" onClick={() => example('TW-977084CDE4167C', '48')}>Bản 49 · Cơ sở 9770</button>
          <button className="iv-link" onClick={() => example('TW-01838DDC95F139', '27')}>Bản 28 · Số dư vừa đổi</button>
          <button className="iv-link" onClick={() => example('TW-03B0BE582CB56E', '52')}>Bản 53 · Nhắc lại</button>
          <button className="iv-link" onClick={() => move({ ...reset, twDate: '2020-04-25', twStep: '40',
            twStore: 'TW-24F48F0D58430B', twSku: 'MASK-C' })}>25/04 · Bản 41 · Điểm tăng</button>
        </div>
        <div className="iv-grid iv-anomaly">
          <form onSubmit={e => {
            e.preventDefault();
            search(String(new FormData(e.currentTarget).get('alias') ?? '').trim().toUpperCase());
          }}>
            <label>Mã cơ sở<span className="iv-input"><input type="search" name="alias" key={q.q} defaultValue={q.q}
              maxLength={17} pattern="[A-Za-z0-9\-]*" placeholder="Tìm theo mã đã ẩn" onChange={e => { if (!e.target.value) search(''); }}/>
              <button type="submit" aria-label="Tìm cơ sở"><Search size={17}/></button></span></label>
          </form>
          <Filter label="Số dư bản tin" value={q.filter} values={balances}
            onChange={twFilter => move({ twFilter, twStore: undefined, twPage: undefined })}/>
        </div>
        {catalog && <>
          <p>Trong số cơ sở khớp từ khóa đã xuất hiện đến mốc chọn, {fmt(catalog.counts.positive)} có số dư dương,
            {' '}{fmt(catalog.counts.zero)} báo 0 và {fmt(catalog.counts.missing)} thiếu bản ghi.</p>
          <div className="iv-minute-picks">{catalog.items.map(r => <button key={r.store} aria-pressed={r.store === store}
            onClick={() => move({ twStore: r.store })}>{r.store}<small>{signal(r.remaining)}</small></button>)}</div>
          <div className="iv-bar">
            <button className="iv-link" onClick={() => move(reset)}>Bỏ lọc cơ sở</button>
            <div className="iv-actions">
              <Button aria-label="Trang cơ sở trước" disabled={catalog.page <= 1} onClick={() => turn(catalog.page-1)}><ChevronLeft size={16}/></Button>
              <span className="iv-note" role="status">{fmt(catalog.total)} cơ sở · Trang {catalog.page}</span>
              <Button aria-label="Trang cơ sở tiếp" disabled={catalog.page*catalog.size >= catalog.total}
                onClick={() => turn(catalog.page+1)}><ChevronRight size={16}/></Button>
            </div>
          </div>
        </>}
      </details>
    </section>
    {list.isError ? <ErrorState error={list.error} onRetry={() => void list.refetch()}/> :
      !catalog ? <Loading label="Đang tra danh mục theo giờ…"/> : !store ?
        <Empty title="Không có cơ sở phù hợp" action={<Button onClick={() => move(reset)}>Xem trang đầu</Button>}/> :
      detail.isError ? <>
        <ErrorState error={detail.error} onRetry={() => void list.refetch().then(() => detail.refetch())}/>
        <Button onClick={() => move(reset)}>Chọn từ đầu danh mục</Button>
      </> : !frame || !list.data ? <Loading label="Đang dựng lại số dư…"/> :
        <Report frame={frame} now={list.data} change={move} refresh={() => void list.refetch()}
          seek={n => { seek(n); slider.current?.focus(); }}/>}
    {list.data && <footer><a href={list.data.source} target="_blank" rel="noreferrer">Nguồn dữ liệu</a> ·
      {' '}<a href={list.data.archive} target="_blank" rel="noreferrer">Lưu trữ bởi Kiang</a> ·
      {' '}<a href={list.data.licenseUrl} target="_blank" rel="noreferrer">{list.data.license}</a>
      <p>SmartStore chỉ giữ mã cơ sở đã ẩn, số thứ tự dòng, thời điểm và hai số dư. {list.data.attribution}</p></footer>}
  </>;
}

export default function IntradayReplay({ params: p, navigate }: Props) {
  const requested = request.safeParse({ date: p.twDate ?? '2020-03-28', step: p.twStep ?? '41', sku: p.twSku ?? 'MASK-A',
    store: p.twStore, page: p.twPage ?? '1', filter: p.twFilter ?? 'all', q: (p.twQ ?? '').toUpperCase(),
    stride: p.twStride ?? '5', review: p.twReview ?? '0' });
  return <>
    <div className="iv-bar">
      <button className="iv-link" onClick={() => navigate({ tab: 'overview' }, true)}><ArrowLeft size={16}/> Về sổ tồn kho</button>
      <Status>NHI · Tháng 3–4/2020</Status>
    </div>
    {requested.success ? <MinuteSelection q={requested.data} navigate={navigate}/> :
      <Empty title="Liên kết bản tin không hợp lệ" action={<Button onClick={() => navigate(initial)}>Chọn lại buổi</Button>}/>}
  </>;
}
