import { useState, type FormEvent, type ReactNode } from 'react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Section, Status, number } from '../ui/primitives';
import { actionLabel, actions, modelLabel, type ModelChoice, type RetailEvent } from './contract';
import {
  getReviewSummary, getSampleReview, ReviewRequestError, reviewerIdPattern, reviewItemForEvent, reviewNoteLimit,
  reviewStatuses, reviewStatusLabel, saveReview, type ReviewItem, type ReviewStatus, type SampleReview,
} from './humanReview';

const reviewQuery = (sample: string, model: ModelChoice) => queryOptions({
  queryKey: ['retailaction', 'human-review', sample, model],
  queryFn: ({signal}) => getSampleReview(sample, model, signal),
  retry: false,
});
const summaryKey = (model: ModelChoice) => ['retailaction', 'human-review-summary', model] as const;
const dateTime = new Intl.DateTimeFormat('vi-VN', {dateStyle: 'short', timeStyle: 'short'});
const statusTone = {PENDING: 'neutral', CONFIRMED: 'success', REJECTED: 'danger', UNCERTAIN: 'warning'} as const;

function ReviewRetry({message, retry}: {message: string; retry: () => void}) {
  return <div className="ra-review-retry">
    <p className="ra-note" role="alert">{message}</p>
    <Button type="button" onClick={retry}>Tải lại rà soát</Button>
  </div>;
}

function ReviewForm({snapshot, event, refetching}: {
  snapshot: SampleReview; event: ReviewItem; refetching: boolean;
}) {
  const client = useQueryClient();
  const [draftStatus, setDraftStatus] = useState<ReviewStatus | null>(null);
  const [draftNote, setDraftNote] = useState<string | null>(null);
  const [reviewerId, setReviewerId] = useState('local-analyst');
  const [saved, setSaved] = useState(false);
  const [reloadRequired, setReloadRequired] = useState(false);
  const queryKey = reviewQuery(snapshot.sample_id, snapshot.model_key).queryKey;
  const status = draftStatus ?? event.status;
  const note = draftNote ?? event.review?.note ?? '';
  const write = useMutation({
    mutationFn: (draft: {status: ReviewStatus; note: string; reviewerId: string}) =>
      saveReview(snapshot, event, draft.status, draft.note, draft.reviewerId),
    onSuccess: next => {
      client.setQueryData<SampleReview>(queryKey, current => {
        if (!current || current.snapshot_sha256 !== snapshot.snapshot_sha256) return current;
        return {...current, items: current.items.map(entry => entry.event_id === next.event_id
          && entry.event_sha256 === next.event_sha256 && entry.version <= next.version ? next : entry)};
      });
      void client.invalidateQueries({queryKey: summaryKey(snapshot.model_key)});
      setDraftStatus(null);
      setDraftNote(null);
      setSaved(true);
      setReloadRequired(false);
    },
    onError: async error => {
      setReloadRequired(true);
      if (error instanceof ReviewRequestError && error.conflict) {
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
    if (!changed || !reviewerValid || write.isPending || refetching || reloadRequired) return;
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
        <select value={status} onChange={change => {setDraftStatus(change.target.value as ReviewStatus); setSaved(false);}}>
          {reviewStatuses.map(value => <option key={value} value={value}>{reviewStatusLabel[value]}</option>)}
        </select>
      </label>
      <label>Người ghi nhận (tự khai báo)
        <input type="text" value={reviewerId} required maxLength={64} pattern="[A-Za-z0-9_\x2D]{1,64}"
          autoComplete="off" spellCheck={false} aria-invalid={!reviewerValid}
          aria-describedby={reviewerValid ? undefined : 'ra-reviewer-format'}
          onChange={change => {setReviewerId(change.target.value); setSaved(false);}}/>
        {!reviewerValid && <span id="ra-reviewer-format" className="ra-note">
          Dùng 1–64 ký tự gồm chữ không dấu, số, dấu gạch ngang hoặc gạch dưới.
        </span>}
      </label>
      <label className="ra-review-note-field">Ghi chú (không bắt buộc)
        <textarea rows={2} maxLength={reviewNoteLimit} value={note}
          onChange={change => {setDraftNote(change.target.value); setSaved(false);}}/>
      </label>
    </fieldset>
    <div className="ra-review-actions">
      <Button type="submit" variant="primary" disabled={!changed || !reviewerValid || write.isPending || reloadRequired || refetching}>
        {write.isPending ? 'Đang lưu…' : 'Lưu rà soát'}
      </Button>
      <span className="ra-note" role="status">{saved ? 'Đã lưu rà soát.' : ''}</span>
    </div>
    {write.isError && (reloadRequired
      ? <ReviewRetry message={write.error.message} retry={() => void reload()}/>
      : <p className="ra-note" role="alert">{write.error.message}</p>)}
    <p className="ra-note">Lưu trên máy chạy SmartStore. Người xem tự khai báo theo phiên cục bộ.</p>
    {event.review && <details className="ra-meta">
      <summary>Thông tin lần lưu gần nhất</summary>
      <p>Mã người xem <code>{event.review.reviewer_id}</code> · Lần lưu {number(event.version)} · <time dateTime={event.review.created_at}>{dateTime.format(new Date(event.review.created_at))}</time></p>
      <p>Bản dự đoán <code>{snapshot.snapshot_sha256.slice(0, 12)}</code> · Mã sự kiện <code>{event.event_id}</code></p>
    </details>}
  </form>;
}

export function HumanReview({sample, model, event}: {sample: string; model: ModelChoice; event: RetailEvent}) {
  const review = useQuery(reviewQuery(sample, model));
  const item = review.data && reviewItemForEvent(review.data, event);
  return <section className="ra-human-review" id="ra-human-review" tabIndex={-1} aria-labelledby="ra-review-title">
    {review.data && item
      ? <ReviewForm key={review.data.snapshot_sha256 + ':' + item.event_sha256} snapshot={review.data} event={item}
          refetching={review.isFetching}/>
      : <>
          <h3 id="ra-review-title">Rà soát dự đoán</h3>
          {review.isPending ? <p className="ra-note" role="status">Đang tải trạng thái rà soát…</p>
            : <ReviewRetry message={review.error?.message ?? 'Chưa tìm thấy sự kiện này trong kho rà soát.'}
                retry={() => void review.refetch()}/>}
        </>}
  </section>;
}

export function HumanReviewAnalytics({sample, model, modelControls, openEvidence}: {
  sample: string; model: ModelChoice; modelControls: ReactNode; openEvidence: () => void;
}) {
  const [allSamples, setAllSamples] = useState(false);
  const scope = allSamples ? null : sample;
  const summary = useQuery({
    queryKey: [...summaryKey(model), scope],
    queryFn: ({signal}) => getReviewSummary(model, scope, signal),
    retry: false,
  });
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
