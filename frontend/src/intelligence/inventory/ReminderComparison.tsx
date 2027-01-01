import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../ui/primitives';
import { fmt } from './contract';
import { downloadRecord } from './download';
import { usePriorRanking, type MinuteCatalog } from './intradayContract';
import { compareReminders, reminderRules, type ReminderRule, type ReminderPlan } from './reminders';

const labels = {
  all: 'Danh sách gốc', first: 'Chỉ cặp mới trong 5 bản', republish: 'Bỏ nhắc khi đăng lại',
  block: 'Nhắc lại mỗi 5 bản', rising: 'Nhắc thêm khi điểm tăng',
};
const hints = {
  all: 'Giữ mọi lượt kiểm tra ở bản tin đang xem.',
  first: 'Ẩn cả những cặp có số dư thay đổi nếu đã xuất hiện trong 5 bản trước.',
  republish: 'Chỉ ẩn cặp đã có ở bản liền trước khi giờ nguồn và số dư đều giữ nguyên.',
  block: 'Giữ cặp mới, cặp trở lại sau gián đoạn và mọi thay đổi số dư. Nhắc lại toàn bộ ở bản 1, 6, 11…',
  rising: 'Như nhắc lại mỗi 5 bản, đồng thời giữ cặp có điểm tăng so với bản liền trước.',
};
type Props = { now: MinuteCatalog; store?: string; sku: string; pick: (store: string, sku: string) => void };
type Row = ReminderPlan['rows'][number];
function reason(row: Row, rule: ReminderRule) {
  if (row.previous === null) return 'Mới trong 5 bản';
  if (row.priorRemaining === null) return 'Trở lại sau gián đoạn';
  if (row.changed) return 'Số dư từ ' + fmt(row.priorRemaining) + ' về ' + fmt(row.remaining);
  if (rule === 'rising' && row.rising) return 'Điểm tăng, số dư giữ nguyên';
  if (rule === 'republish' && !row.keep.republish) return 'Đăng lại cùng giờ nguồn';
  if (row.boundary && (rule === 'rising' || rule === 'block')) return 'Đến lượt nhắc định kỳ';
  return 'Số dư giữ nguyên';
}

function Preview({ plan, store, sku, pick }: Omit<Props,'now'> & { plan: ReminderPlan }) {
  const [rule, setRule] = useState<ReminderRule>('republish');
  const [hidden, setHidden] = useState(false);
  const [page, setPage] = useState(0);
  const { rows, replayReference: ref } = plan;
  const skipped = rows.filter(r => !r.keep[rule]);
  const changes = skipped.filter(r => r.changed).length;
  const displayed = hidden ? skipped : rows.filter(r => r.keep[rule]);
  const selected = rows.find(r => r.store === store && r.sku === sku);
  const start = page*6;
  const view = (rule: ReminderRule, hidden: boolean) => { setRule(rule); setHidden(hidden); setPage(0); };
  return <section aria-label="So sánh lượt nhắc" className="iv-reminders">
    <div className="iv-bar"><h3>Lượt còn lại ở bản {ref.step+1}</h3><Status>Mô phỏng</Status></div>
    <p>Chọn cách nhắc để xem từng cặp cơ sở và loại hàng. Giữ thứ hạng gốc, không bù lượt hoặc gửi thông báo.</p>
    <div className="iv-reminder-options">{reminderRules.map(k =>
      <button key={k} aria-pressed={rule === k} onClick={() => view(k, false)}>
        <b>{rows.filter(r => r.keep[k]).length}</b>{labels[k]}
      </button>)}</div>
    <p>{hints[rule]}</p>
    <div role="status"><strong>Giữ {rows.length-skipped.length} · Ẩn {skipped.length}</strong>
      {changes > 0 && <p className="iv-warning">Có {changes} lượt bị ẩn dù số dư vừa thay đổi.</p>}
      {selected && <p>{store} · {sku} · {selected.keep[rule] ? 'Giữ' : 'Ẩn'} hạng {selected.position}
        {' · '}{reason(selected,rule)}</p>}
    </div>
    <div className="iv-actions">
      <Button aria-pressed={hidden} disabled={!skipped.length} onClick={() => view(rule,!hidden)}>
        {hidden ? 'Xem các lượt giữ lại' : 'Xem các lượt bị ẩn'}
      </Button>
      <Button onClick={() => downloadRecord(plan, ['nhi', ref.date, String(ref.step+1), 'reminders'])}>
        <Download size={16}/> Lưu so sánh
      </Button>
    </div>
    <div className="iv-minute-picks" aria-label={hidden ? 'Các lượt bị ẩn' : 'Các lượt giữ lại'}>
      {displayed.slice(start, start+6).map(r => <button key={r.position} onClick={() => pick(r.store,r.sku)}
        aria-pressed={r.store === store && r.sku === sku}>
        <b>{hidden ? 'Ẩn' : 'Giữ'} #{r.position} · {fmt(r.risk*100,2)}%</b>
        <small>{r.store} · {r.sku}</small>{fmt(r.remaining)} chiếc<small>{reason(r,rule)}</small>
      </button>)}
    </div>
    <div className="iv-actions">
      <Button aria-label="Trang nhắc trước" disabled={!page} onClick={() => setPage(page-1)}><ChevronLeft size={16}/></Button>
      <span role="status">{displayed.length ? (start+1) + '–' + Math.min(displayed.length,start+6) + ' / ' + displayed.length :
        'Không có lượt giữ lại'}</span>
      <Button aria-label="Trang nhắc tiếp" disabled={start+6 >= displayed.length} onClick={() => setPage(page+1)}><ChevronRight size={16}/></Button>
    </div>
    <p>Xuất hiện trên danh sách chưa xác nhận đã kiểm tra thực tế. Tệp lưu có đủ năm cách nhắc, phiên bản và mã đối chiếu.</p>
  </section>;
}

export function ReminderComparison({ now, ...props }: Props) {
  const previous = usePriorRanking(now);
  const before = now.data.step > 0 ? previous.data : undefined;
  const [state, setState] = useState<{ now: MinuteCatalog; before?: MinuteCatalog; error?: Error; plan?: ReminderPlan }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (now.data.step && !before) return;
    let active = true;
    compareReminders(now, before).then(
      plan => { if (active) setState({ now, before, plan }); },
      error => { if (active) setState({ now, before, error }); });
    return () => { active = false; };
  }, [now, before, attempt]);
  const verified = state?.now === now && state.before === before ? state : undefined;
  if (previous.isFetching) return <Loading label="Đang đọc bản liền trước…"/>;
  if (previous.isError || verified?.error) return <ErrorState error={previous.error ?? verified?.error} onRetry={() => {
    setState(undefined);
    setAttempt(x => x+1);
    if (now.data.step) void previous.refetch();
  }}/>;
  return verified?.plan ? <Preview key={verified.plan.outputChecksum} plan={verified.plan} {...props}/> :
    <Loading label="Đang đối chiếu hai danh sách…"/>;
}
