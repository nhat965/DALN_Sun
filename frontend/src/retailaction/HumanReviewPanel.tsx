import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Section, Status, number } from '../ui/primitives';
import { actionLabel, actions, modelLabel, type ModelChoice, type RetailEvent } from './contract';
import {
  getReviewSummary, getSampleReview, predictionDigest, ReviewRequestError, reviewHistoryForEvent, reviewerIdPattern, reviewItemForEvent, reviewNoteLimit,
  reviewStatuses, reviewStatusLabel, saveReview, type ReviewItem, type ReviewStatus, type SampleReview,
} from './humanReview';

const reviewQuery = (sample: string, model: ModelChoice) => queryOptions({
  queryKey: ['retailaction', 'human-review', sample, model],
  queryFn: ({signal}) => getSampleReview(sample, model, signal),
  retry: false,
});
const summaryKey = (model: ModelChoice) => ['retailaction', 'human-review-summary', model] as const;
export const reviewSummaryQuery = (model: ModelChoice, sample: string | null) => queryOptions({
  queryKey: [...summaryKey(model), sample],
  queryFn: ({signal}) => getReviewSummary(model, sample, signal),
  retry: false,
});
const dateTime = new Intl.DateTimeFormat('vi-VN', {dateStyle: 'short', timeStyle: 'short'});
const statusTone = {PENDING: 'neutral', CONFIRMED: 'success', REJECTED: 'danger', UNCERTAIN: 'warning'} as const;

function ReviewRetry({message, retry}: {message: string; retry: () => void}) {
  return <div className="ra-review-retry">
    <p className="ra-note" role="alert">{message}</p>
    <Button type="button" onClick={retry}>Tải lại rà soát</Button>
  </div>;
}

function ReviewForm({snapshot, event, refetching, readError, retryRead}: {
  snapshot: SampleReview; event: ReviewItem; refetching: boolean;
  readError: boolean; retryRead: () => void;
}) {
  const client = useQueryClient();
  const [draftStatus, setDraftStatus] = useState<ReviewStatus | null>(null);
  const [draftNote, setDraftNote] = useState<string | null>(null);
  const [reviewerId, setReviewerId] = useState('local-analyst');
  const [saved, setSaved] = useState(false);
  const [reloadRequired, setReloadRequired] = useState(false);
  const [confirmVersion, setConfirmVersion] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(5);
  const [draftVersion, setDraftVersion] = useState<number | null>(null);
  const original = useRef({snapshot: snapshot.snapshot_sha256, event: event.event_sha256});
  const lineageChanged = original.current.snapshot !== snapshot.snapshot_sha256
    || original.current.event !== event.event_sha256;
  const history = reviewHistoryForEvent(snapshot, event);
  const queryKey = reviewQuery(snapshot.sample_id, snapshot.model_key).queryKey;
  const status = draftStatus ?? event.status;
  const note = draftNote ?? event.review?.note ?? '';
  const mustConfirm = confirmVersion || (draftVersion !== null && draftVersion !== event.version);
  const captureVersion = () => {
    setDraftVersion(version => version ?? event.version);
    setSaved(false);
  };
  const write = useMutation({
    mutationFn: (draft: {status: ReviewStatus; note: string; reviewerId: string}) =>
      saveReview(snapshot, event, draft.status, draft.note, draft.reviewerId),
    onSuccess: next => {
      client.setQueryData<SampleReview>(queryKey, current => {
        if (!current || current.snapshot_sha256 !== snapshot.snapshot_sha256) return current;
        if (!next.review || current.history.some(entry => entry.record_id === next.review?.record_id)) return current;
        const previous = current.items.find(entry => entry.event_id === next.event_id);
        if (!previous || previous.event_sha256 !== next.event_sha256 || previous.version + 1 !== next.version) return current;
        return {...current, history: [...current.history, next.review], items: current.items.map(entry => entry.event_id === next.event_id
          && entry.event_sha256 === next.event_sha256 && entry.version <= next.version ? next : entry)};
      });
      void client.invalidateQueries({queryKey: summaryKey(snapshot.model_key)});
      void client.invalidateQueries({queryKey, exact: true});
      setDraftStatus(null);
      setDraftNote(null);
      setDraftVersion(null);
      setSaved(true);
      setReloadRequired(false);
      setConfirmVersion(false);
    },
    onError: async error => {
      setReloadRequired(true);
      if (error instanceof ReviewRequestError && error.conflict) {
        setConfirmVersion(true);
        try {
          await client.refetchQueries({queryKey, exact: true}, {throwOnError: true});
          setReloadRequired(false);
        } catch { /* The form retains its draft and requires an explicit refresh. */ }
      }
    },
  });
  const changed = !event.review || status !== event.status || note.trim() !== event.review.note
    || reviewerId !== event.review.reviewer_id;
  const reviewerValid = reviewerIdPattern.test(reviewerId);
  const save = (form: FormEvent<HTMLFormElement>) => {
    form.preventDefault();
    if (!changed || !reviewerValid || write.isPending || refetching || readError || reloadRequired || mustConfirm || lineageChanged) return;
    setSaved(false);
    write.mutate({status, note, reviewerId});
  };
  const reload = async () => {
    try {
      await client.refetchQueries({queryKey, exact: true}, {throwOnError: true});
      setReloadRequired(false);
      write.reset();
    } catch { /* Preserve the unsaved draft. */ }
  };
  return <form className="ra-review-form" onSubmit={save}>
    <div className="ra-review-heading">
      <div>
        <h3 id="ra-review-title">Rà soát dự đoán</h3>
        <p className="ra-note">{actionLabel[event.action_class]} · Mẫu {snapshot.sample_id}</p>
      </div>
      <Status tone={statusTone[event.status]}>{reviewStatusLabel[event.status]}</Status>
    </div>
    <fieldset disabled={write.isPending} className="ra-review-fields">
      <label>Kết luận của người xem
        <select value={status} onChange={change => {setDraftStatus(change.target.value as ReviewStatus); captureVersion();}}>
          {reviewStatuses.map(value => <option key={value} value={value}>{reviewStatusLabel[value]}</option>)}
        </select>
      </label>
      <label>Người ghi nhận (tự khai báo)
        <input type="text" value={reviewerId} required maxLength={64} pattern="[A-Za-z0-9_\x2D]{1,64}"
          autoComplete="off" spellCheck={false} aria-invalid={!reviewerValid}
          aria-describedby={reviewerValid ? undefined : 'ra-reviewer-format'}
          onChange={change => {setReviewerId(change.target.value); captureVersion();}}/>
        {!reviewerValid && <span id="ra-reviewer-format" className="ra-note">
          Dùng 1–64 ký tự gồm chữ không dấu, số, dấu gạch ngang hoặc gạch dưới.
        </span>}
      </label>
      <label className="ra-review-note-field">Ghi chú (không bắt buộc)
        <textarea rows={2} maxLength={reviewNoteLimit} value={note}
          onChange={change => {setDraftNote(change.target.value); captureVersion();}}/>
      </label>
    </fieldset>
    <div className="ra-review-actions">
      <Button type="submit" variant="primary" disabled={!changed || !reviewerValid || write.isPending || reloadRequired || refetching || readError || mustConfirm || lineageChanged}>
        {write.isPending ? 'Đang lưu…' : 'Lưu rà soát'}
      </Button>
      <span className="ra-note" role="status">{saved ? 'Đã lưu rà soát.' : ''}</span>
    </div>
    {write.isError && (reloadRequired
      ? <ReviewRetry message={write.error.message} retry={() => void reload()}/>
      : <p className="ra-note" role="alert">{write.error.message}</p>)}
    {readError && !reloadRequired && <ReviewRetry message="Chưa tải lại được trạng thái mới nhất." retry={retryRead}/>}
    {lineageChanged ? <p className="ra-note" role="alert">
      Bản dự đoán đã thay đổi. Hãy mở lại bằng chứng và kiểm tra sự kiện trước khi ghi nhận.
    </p> : mustConfirm && !reloadRequired && !readError && <div className="ra-review-retry">
      <p className="ra-note">Kiểm tra trạng thái hiện tại trước khi ghi lại. Kết luận đang lưu là <strong>{reviewStatusLabel[event.status]}</strong> · {event.version ? 'Lần ' + number(event.version) : 'Chưa có lần lưu'}.</p>
      <Button type="button" disabled={refetching} onClick={() => {setConfirmVersion(false); setDraftVersion(event.version); write.reset();}}>Giữ nội dung đang nhập</Button>
    </div>}
    <p className="ra-note">Lưu trên máy chạy SmartStore. Mã người ghi nhận do người xem tự khai báo.</p>
    <details className="ra-meta">
      <summary>Lịch sử rà soát{history.length ? ' · ' + number(history.length) + ' lần lưu' : ''}</summary>
      {history.length ? <>
        <ol className="ra-review-history">
          {history.slice(0, historyLimit).map((entry, index) => <li key={entry.record_id}>
            <div className="ra-review-history-title">
              <strong>{reviewStatusLabel[entry.status]}</strong>
              <span>Lần {number(entry.record_version)}{index === 0 ? ' · Hiện tại' : ''}</span>
            </div>
            <p>Mã tự khai báo <code>{entry.reviewer_id}</code> · <time dateTime={entry.created_at}>{dateTime.format(new Date(entry.created_at))}</time></p>
            {entry.note && <p className="ra-review-history-note">{entry.note}</p>}
          </li>)}
        </ol>
        {history.length > historyLimit && <Button type="button" onClick={() => setHistoryLimit(value => value + 5)}>
          Xem thêm {number(Math.min(5, history.length - historyLimit))} lần lưu
        </Button>}
      </> : <p>Chưa có bản ghi cho dự đoán này.</p>}
      <p>Bản dự đoán <code>{snapshot.snapshot_sha256.slice(0, 12)}</code> · Mã sự kiện <code>{event.event_id}</code></p>
    </details>
  </form>;
}

export function HumanReview({sample, model, event, refreshEvidence}: {
  sample: string; model: ModelChoice; event: RetailEvent; refreshEvidence: () => void;
}) {
  const review = useQuery(reviewQuery(sample, model));
  const digest = useQuery({
    queryKey: ['retailaction', 'prediction-digest', sample, model, JSON.stringify(event)],
    queryFn: () => predictionDigest(event),
    retry: false,
    staleTime: Infinity,
  });
  const item = review.data && reviewItemForEvent(review.data, event);
  return <section className="ra-human-review" id="ra-human-review" tabIndex={-1} aria-labelledby="ra-review-title">
    {review.data && item && item.event_sha256 === digest.data
      ? <ReviewForm snapshot={review.data} event={item}
          refetching={review.isFetching} readError={review.isError} retryRead={() => void review.refetch()}/>
      : <>
          <h3 id="ra-review-title">Rà soát dự đoán</h3>
          {review.isPending || digest.isPending ? <p className="ra-note" role="status">Đang kiểm tra trạng thái rà soát…</p>
            : review.isError ? <ReviewRetry message={review.error.message} retry={() => void review.refetch()}/>
            : digest.isError ? <p className="ra-note" role="alert">Trình duyệt chưa xác minh được mã dự đoán.</p>
            : <div className="ra-review-retry"><p className="ra-note" role="alert">Bản dự đoán đang xem không khớp với kho rà soát.</p>
              <Button type="button" onClick={() => {refreshEvidence(); void review.refetch();}}>Tải lại bằng chứng</Button></div>}
        </>}
  </section>;
}

export function HumanReviewAnalytics({sample, model, modelControls, openEvidence}: {
  sample: string; model: ModelChoice; modelControls: ReactNode; openEvidence: () => void;
}) {
  const [allSamples, setAllSamples] = useState(false);
  const scope = allSamples ? null : sample;
  const summary = useQuery(reviewSummaryQuery(model, scope));
  const data = summary.data;
  const scopeLabel = scope === null ? 'Toàn bộ tập kiểm định' : 'Mẫu ' + scope;
  return <Section title="Kết quả rà soát"
    description={scopeLabel + ' · ' + modelLabel[model] + ' · Bản ghi người xem trên máy chạy SmartStore'}
    action={<Button type="button" onClick={openEvidence}>Mở dự đoán AI</Button>}>
    <div className="ra-body">
      <div className="ra-review-scope">
        <label className="ra-model-select">Phạm vi rà soát
          <select value={allSamples ? 'all' : 'sample'} onChange={event => setAllSamples(event.target.value === 'all')}>
            <option value="sample">Mẫu đang xem · {sample}</option>
            <option value="all">Toàn bộ tập kiểm định</option>
          </select>
        </label>
        {modelControls}
      </div>
      {summary.isPending ? <p className="ra-note" role="status">Đang tải số liệu rà soát…</p>
        : summary.isError ? <ReviewRetry message={summary.error.message} retry={() => void summary.refetch()}/>
        : data && <div className="ra-review-totals">
          <dl className="ra-facts ra-facts--wide">
            <div><dt>Sự kiện AI phát hiện</dt><dd>{number(data.ai_event_count)}</dd></div>
            <div><dt>Sự kiện có bản ghi rà soát</dt><dd>{number(data.reviewed_event_count)}</dd></div>
          </dl>
          {!data.ai_event_count ? <p className="ra-note">Phạm vi này chưa có sự kiện AI để rà soát.</p> : <>
            {!data.reviewed_event_count && <p className="ra-note">Chưa có bản ghi rà soát trong phạm vi này.</p>}
            <table className="ra-scores ra-review-distribution">
              <caption>Phân bố thao tác theo nguồn và kết luận</caption>
              <thead><tr><th scope="col">Kết quả</th><th scope="col">Lấy</th><th scope="col">Đặt</th><th scope="col">Chạm</th><th scope="col">Tổng</th></tr></thead>
              <tbody>
                {(['PREDICTION', ...reviewStatuses] as const).map(key => <tr key={key}>
                  <th scope="row">{key === 'PREDICTION' ? 'Dự đoán AI' : reviewStatusLabel[key]}</th>
                  {actions.map(action => <td key={action}>{number(data.action_distribution[key][action])}</td>)}
                  <td>{number(key === 'PREDICTION' ? data.ai_event_count : data.status_counts[key])}</td>
                </tr>)}
              </tbody>
            </table>
            <p className="ra-note">Bảng dùng kết luận mới nhất của từng sự kiện. Chờ rà soát gồm cả sự kiện chưa có bản ghi. Số liệu chỉ áp dụng cho các clip đã chọn trong RetailAction.</p>
          </>}
        </div>}
    </div>
  </Section>;
}
