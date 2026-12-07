import { useState } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { ArrowRight, Film, Layers3, ShieldCheck } from 'lucide-react';
import { Button, Empty, ErrorState, Loading, Section, Stat, Status, number } from '../ui/primitives';
import { actionLabel, actions, channelLabel, defaultRetailActionSelection, modelLabel, models, rankLabel, ranks, type Channel, type EventChannel,
  type EventTask, type ModelChoice, type Overview, type RetailActionSelection, type RetailEvent, type Sample, type Summary } from './contract';
import { PairPlayer } from './PairPlayer';
import { HumanReview, HumanReviewAnalytics } from './HumanReviewPanel';
import { retailSampleQuery, retailSamplesQuery } from './queries';
import { channelEvents, filterSamples, type Filter } from './review';
import './retailaction.css';

export { retailOverviewQuery } from './queries';

const panels = [
  ['overview', 'Tổng quan'],
  ['evidence', 'Xem bằng chứng'],
  ['comparison', 'So sánh nhãn và AI'],
  ['analytics', 'Thống kê'],
] as const;
type Panel = typeof panels[number][0];

const percent = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : number(value * 100) + '%';
const normalizedDistance = new Intl.NumberFormat('vi-VN', {maximumFractionDigits: 3});

function unavailable(status?: EventChannel['status']) {
  if (status === 'MODEL_NOT_AVAILABLE') return 'Chưa có mô hình khả dụng cho phạm vi này.';
  if (status === 'NOT_EVALUATED') return 'Mẫu này chưa có kết quả từ mô hình.';
  return 'Chưa có dữ liệu cho mục này.';
}

function Breakdown({counts, shares, total, unit}: {
  counts: Overview['counts']['classes']; shares?: Summary['class_share']; total: number; unit: string;
}) {
  return <ul className="ra-breakdown">
    {actions.map(action => {
      const share = shares ? shares[action] : total > 0 ? counts[action] / total : null;
      return <li key={action}>
        <div><span>{actionLabel[action]} <small>({action})</small></span>
          <strong>{number(counts[action])} {unit} <small>· {percent(share)}</small></strong></div>
        {share != null && <span className="ra-meter" aria-hidden="true"><span style={{width: share * 100 + '%'}}/></span>}
      </li>;
    })}
  </ul>;
}

function OverviewPanel({overview, openEvidence}: {overview: Overview; openEvidence: () => void}) {
  const {counts, quality, dataset, model} = overview;
  return <>
    <div className="ra-overview-stats">
      <Stat label="Video clip" value={number(counts.videos)} note="Hai góc nhìn xếp hạng theo từng mẫu" icon={Film}/>
      <Stat label="Thao tác có nhãn" value={number(counts.events)} note="Mỗi thao tác được đếm một lần" icon={Layers3}/>
      <Stat label="Mẫu kiểm định" value={number(counts.validation)} note="Phạm vi xem bằng chứng" icon={ShieldCheck}/>
    </div>
    <div className="ra-columns">
      <Section title="Các nhóm thao tác" description={number(counts.events) + ' thao tác có nhãn trong cả ba tập.'}>
        <div className="ra-body">
          <Breakdown counts={counts.classes} total={counts.events} unit="lượt"/>
          <p className="ra-note">Số nhãn chênh lệch lớn giữa các nhóm. Mẫu chạm hiếm hơn mẫu lấy.</p>
        </div>
      </Section>
      <Section title="Phạm vi dữ liệu" description="Video thực và nhãn do nhà phát hành RetailAction cung cấp.">
        <div className="ra-body">
          <dl className="ra-facts">
            <div><dt>Tập huấn luyện</dt><dd>{number(counts.train)} mẫu</dd></div>
            <div><dt>Tập kiểm định</dt><dd>{number(counts.validation)} mẫu</dd></div>
            <div><dt>Tập kiểm thử</dt><dd>{number(counts.test)} mẫu · chưa mở đánh giá</dd></div>
            <div><dt>Mô hình CPU thử nghiệm</dt><dd>{model.status === 'AVAILABLE' ? 'Có kết quả kiểm định nội bộ' : 'Chưa khả dụng'}</dd></div>
          </dl>
          <p className="ra-note">Mô hình chưa đủ bằng chứng để dùng trong vận hành cửa hàng.</p>
          <Button variant="primary" onClick={openEvidence}>Mở mẫu kiểm định<ArrowRight size={16}/></Button>
        </div>
      </Section>
    </div>
    <Section title="Chất lượng bản ghi" description="Số lượt góc nhìn trong toàn bộ bộ dữ liệu.">
      <div className="ra-body">
        <dl className="ra-facts ra-facts--wide">
          <div><dt>Thiếu mốc thời gian</dt><dd>{number(quality.null_timestamp_views)}</dd></div>
          <div><dt>Lệch số mốc và số khung</dt><dd>{number(quality.frame_timestamp_mismatch_views)}</dd></div>
          <div><dt>Nhiều hơn 32 khung</dt><dd>{number(quality.over32_frame_views)}</dd></div>
        </dl>
        <p className="ra-note">Góc nhìn 1 và 2 được đặt lại theo từng mẫu. RetailAction chưa có mặt bằng, định danh cửa hàng hoặc dữ liệu giao dịch.</p>
        <details className="ra-meta"><summary>Phiên bản và phạm vi nghiên cứu</summary><div>
          <p>Bản dữ liệu <code>{dataset.revision}</code> · phân loại tài sản <strong>real</strong></p>
          {model.status === 'AVAILABLE' && <p>Mô hình <code>{model.name}</code>{model.revision && <> · bản <code>{model.revision}</code></>}</p>}
          <p>Đồng bộ vật lý giữa hai góc nhìn chưa được xác minh.</p>
        </div></details>
      </div>
    </Section>
  </>;
}

function EventList({channel, result, events, selected, choose, modelTask}: {
  channel: Channel; result: EventChannel; events: RetailEvent[]; selected?: RetailEvent;
  modelTask?: EventTask; choose: (event: RetailEvent) => void;
}) {
  if (result.status !== 'AVAILABLE') return <p className="ra-note" role="status">{unavailable(result.status)}</p>;
  if (!events.length) return <p className="ra-note">{channel === 'annotation'
    ? 'Mẫu này không có thao tác được gắn nhãn.'
    : modelTask === 'CLIP_CLASSIFICATION' ? 'Không có nhãn phân loại đạt ngưỡng.' : 'Không có sự kiện dự đoán đạt ngưỡng.'}</p>;
  return <ul className="ra-events">
    {events.map((event, index) => <li key={event.event_id}>
      <button type="button" aria-pressed={selected?.event_id === event.event_id} onClick={() => choose(event)}>
        <span><strong>{actionLabel[event.action_class]}</strong><small>{channel === 'annotation' ? 'Nhãn ' + (index + 1) :
          event.task === 'CLIP_CLASSIFICATION' ? 'Phân loại clip' : 'Sự kiện dự đoán'}</small></span>
        <span>{event.temporal.state === 'AVAILABLE' ? percent(event.temporal.start) + '–' + percent(event.temporal.end) : 'Chưa xác định khoảng'}
          {event.source_type === 'PREDICTION' && <small>Điểm mô hình {percent(event.confidence)}</small>}</span>
      </button>
    </li>)}
  </ul>;
}

function SamplePicker({sampleId, onSample}: {sampleId: string; onSample: (sample: string) => void}) {
  const [text, setText] = useState('');
  const [action, setAction] = useState<Filter>('all');
  const samples = useQuery(retailSamplesQuery);
  const matching = filterSamples(samples.data ?? [], text, action);
  const outside = Boolean(samples.data?.some(row => row.sample_id === sampleId) && !matching.some(row => row.sample_id === sampleId));
  return <Section title="Chọn mẫu kiểm định" description="Lọc theo mã gốc hoặc thao tác có nhãn.">
    <div className="ra-body">
      <div className="ra-fields">
        <label>Tìm mã mẫu<input type="search" placeholder="Ví dụ 000000" inputMode="numeric" value={text} onChange={event => setText(event.target.value)}/></label>
        <label>Lọc thao tác<select value={action} onChange={event => setAction(event.target.value as Filter)}>
          <option value="all">Tất cả mẫu</option>
          {actions.map(kind => <option key={kind} value={kind}>{actionLabel[kind]}</option>)}
          <option value="none">Mẫu không có nhãn thao tác</option>
          <option value="missing">Thiếu dữ liệu góc nhìn</option>
        </select></label>
        <label>Mẫu đang xem<select value={outside ? '' : sampleId} disabled={!matching.length} onChange={event => onSample(event.target.value)}>
          {outside && <option value="" disabled>Chọn mẫu phù hợp</option>}
          {matching.map(row => <option key={row.sample_id} value={row.sample_id}>{row.sample_id} · {row.classes.map(kind => actionLabel[kind]).join(', ') || 'Không có nhãn thao tác'}</option>)}
        </select></label>
      </div>
      {samples.isPending ? <p role="status" className="ra-note">Đang tải danh sách mẫu…</p> :
        samples.isError ? <div className="ra-picker-error" role="status"><span>{samples.error.message}</span>
          <Button onClick={() => void samples.refetch()}>Tải lại danh sách</Button></div> :
          <p className="ra-note" aria-live="polite">{number(matching.length)} / {number(samples.data.length)} mẫu
            {outside ? ' · Mẫu đang mở ' + sampleId + ' nằm ngoài bộ lọc.' : '.'}</p>}
    </div>
  </Section>;
}

function ComparisonMetrics({evaluation, selectedModel}: {evaluation: Overview['evaluation']; selectedModel: ModelChoice}) {
  const rows = Object.entries(evaluation?.models ?? {}).filter(([, result]) => result.presence);
  const perClass = evaluation?.models[selectedModel]?.per_class;
  const reference = evaluation?.reference?.presence;
  const selectedPresence = evaluation?.models[selectedModel]?.presence;
  const selectedDetail = evaluation?.models[selectedModel];
  const touchClips = evaluation?.support?.action_clip_support?.touch;
  const touchEvents = evaluation?.support?.action_event_support?.touch;
  if (!rows.length) return <Section title="Kết quả kiểm định nội bộ">
    <p className="ra-body ra-note">Chưa có kết quả kiểm định mô hình trong nguồn này.</p>
  </Section>;
  return <Section title="Kết quả kiểm định nội bộ"
    description="Nhận biết clip có thao tác, trên tập kiểm định của thử nghiệm. Đây là kết quả nội bộ của mô hình thử nghiệm.">
    <div className="ra-body ra-score-wrap">
      <table className="ra-scores"><thead><tr><th scope="col">Đầu vào</th><th scope="col">Precision</th><th scope="col">Recall</th><th scope="col">F1</th></tr></thead>
        <tbody>{rows.map(([model, result]) => <tr key={model}><th scope="row">{modelLabel[model as ModelChoice] ?? model}</th>
          <td>{percent(result.presence?.precision)}</td><td>{percent(result.presence?.recall)}</td><td>{percent(result.presence?.f1)}</td></tr>)}
          {reference && <tr><th scope="row">Đối chứng luôn báo có thao tác</th>
            <td>{percent(reference.precision)}</td><td>{percent(reference.recall)}</td><td>{percent(reference.f1)}</td></tr>}</tbody>
      </table>
      <p className="ra-note">Precision tính trên dự đoán có thao tác. Recall tính trên clip có nhãn thao tác. F1 kết hợp hai giá trị này.</p>
      {selectedPresence?.specificity != null && <p className="ra-note">
        Nhận đúng clip không thao tác {percent(selectedPresence.specificity)} · Báo nhầm {number(selectedPresence.fp_negative)} / {number(selectedPresence.negative_clips)} clip âm tính.
      </p>}
      {selectedDetail?.gate && <p className="ra-note" role="status">
        Bộ lọc bỏ sót {number(selectedDetail.gate.positive_false_negatives)} / {number(selectedDetail.gate.positive_clips)} clip có thao tác. Recall còn {percent(selectedPresence?.recall)}.
      </p>}
      {selectedDetail?.count_error && <p className="ra-note">
        Trên {number(selectedDetail.count_error.samples)} clip, sai số đếm tuyệt đối trung bình {normalizedDistance.format(selectedDetail.count_error.mae)} thao tác/clip.
        Chênh lệch có dấu giữa dự đoán và nhãn {normalizedDistance.format(selectedDetail.count_error.bias)} thao tác/clip.
      </p>}
      {reference?.f1 != null && selectedPresence?.f1 != null && reference.f1 > selectedPresence.f1 &&
        <p className="ra-note">Ở phép kiểm tra clip có thao tác, F1 của đối chứng cao hơn cấu hình mô hình đang chọn.</p>}
      {perClass && <>
        <h3>Kết quả theo loại thao tác · {modelLabel[selectedModel]}</h3>
        <table className="ra-scores">
          <caption className="ra-note">Phân loại nhiều nhãn ở cấp clip trong tập kiểm định.</caption>
          <thead><tr><th scope="col">Thao tác</th><th scope="col">Precision</th><th scope="col">Recall</th><th scope="col">F1</th><th scope="col">Clip có nhãn</th></tr></thead>
          <tbody>{actions.map(action => <tr key={action}>
            <th scope="row">{actionLabel[action]}</th><td>{percent(perClass[action]?.precision)}</td>
            <td>{percent(perClass[action]?.recall)}</td><td>{percent(perClass[action]?.f1)}</td>
            <td>{number(perClass[action]?.support ?? evaluation?.support?.action_clip_support?.[action])}</td>
          </tr>)}</tbody>
        </table>
      </>}
      {selectedDetail?.temporal && <>
        <h3>Định vị khoảng thao tác</h3>
        <p className="ra-note">F1 {percent(selectedDetail.temporal.micro?.f1)} ở ngưỡng chồng lấp {percent(selectedDetail.temporal.threshold)}.</p>
      </>}
      {selectedDetail?.point_error_by_view && <>
        <h3>Điểm chạm của sự kiện ghép được</h3>
        {ranks.map(rank => {
          const point = selectedDetail.point_error_by_view?.[rank];
          return <p key={rank} className="ra-note">{rankLabel[rank]} · {point?.mean == null
            ? 'Chưa đo được sai số'
            : 'Sai số trung bình ' + normalizedDistance.format(point.mean) + ' theo tọa độ ảnh chuẩn hóa'} · {number(point?.support)} / {number(point?.temporal_match_count)} sự kiện có điểm để so sánh.</p>;
        })}
      </>}
      {touchClips != null && touchEvents != null &&
        <p className="ra-note">Nhãn chạm chỉ có {number(touchClips)} clip và {number(touchEvents)} sự kiện trong tập kiểm định.</p>}
      <p className="ra-note">Kết quả còn hạn chế. Mô hình chưa đủ bằng chứng để dùng trong vận hành cửa hàng.</p>
      <details className="ra-meta"><summary>Giao thức kiểm định nội bộ</summary><code>{evaluation?.protocol}</code></details>
    </div>
  </Section>;
}

function SummaryCard({summary, channel, scope, openEvidence}: {
  summary?: Summary; channel: Channel; scope: string; openEvidence?: () => void;
}) {
  const prediction = channel === 'prediction';
  return <Section title={channelLabel[channel]} description={scope}
    action={openEvidence && <Button onClick={openEvidence}>Xem bằng chứng<ArrowRight size={15}/></Button>}>
    <div className="ra-body">{summary?.status === 'AVAILABLE' ? <>
      <dl className="ra-facts ra-facts--wide">
        <div><dt>Mẫu trong phạm vi</dt><dd>{number(summary.sample_count)}</dd></div>
        <div><dt>{prediction ? 'Thao tác dự đoán' : 'Thao tác có nhãn'}</dt><dd>{number(summary.event_count)}</dd></div>
        <div><dt>{prediction ? 'Mẫu có thao tác dự đoán' : 'Mẫu có thao tác'}</dt><dd>{number(summary.positive_samples)} / {number(summary.sample_count)}</dd></div>
        <div><dt>{prediction ? 'Mẫu không có dự đoán đạt ngưỡng' : 'Mẫu không có nhãn thao tác'}</dt><dd>{number(summary.no_event_samples)} / {number(summary.sample_count)}</dd></div>
        <div><dt>{prediction ? 'Mẫu có nhiều thao tác dự đoán' : 'Mẫu có nhiều thao tác'}</dt><dd>{number(summary.multi_event_samples)} / {number(summary.sample_count)}</dd></div>
      </dl>
      {summary.class_counts && <Breakdown counts={summary.class_counts} shares={summary.class_share} total={summary.event_count} unit="lượt"/>}
      {prediction && summary.confidence && <p className="ra-note">Điểm mô hình trung bình {percent(summary.confidence.mean)} trên {number(summary.confidence.count)} kết quả.</p>}
      <p className="ra-note">Một thao tác được đếm một lần cho cả hai góc nhìn.</p>
    </> : <p className="ra-note" role="status">{unavailable(summary?.status)}</p>}</div>
  </Section>;
}

export function RetailActionWorkspace({overview, selection, onSelectionChange, initialPanel = 'overview'}: {
  overview: UseQueryResult<Overview, Error>; selection?: RetailActionSelection;
  onSelectionChange?: (selection: RetailActionSelection) => void; initialPanel?: Panel;
}) {
  const [panel, setPanel] = useState<Panel>(initialPanel);
  const [localSelection, setLocalSelection] = useState(defaultRetailActionSelection);
  const {sampleId, model} = selection ?? localSelection;
  const [channel, setChannel] = useState<Channel>(initialPanel === 'evidence' ? 'prediction' : 'annotation');
  const [eventId, setEventId] = useState<string | null>(null);
  const [eventSelection, setEventSelection] = useState(0);
  const sample = useQuery({...retailSampleQuery(sampleId, model), enabled: panel !== 'overview'});
  const showEvidence = (nextChannel: Channel, event?: RetailEvent) => {
    setChannel(nextChannel);
    setEventId(event?.event_id ?? null);
    setEventSelection(value => value + 1);
    setPanel('evidence');
  };
  const updateSelection = (next: RetailActionSelection) => {
    setLocalSelection(next);
    onSelectionChange?.(next);
    setEventId(null);
  };
  const updateSample = (id: string) => updateSelection({sampleId: id, model});
  const updateModel = (value: ModelChoice) => updateSelection({sampleId, model: value});
  const data: Sample | undefined = sample.data;
  const events = data ? channelEvents(channel, data[channel]) : [];
  const selected = events.find(event => event.event_id === eventId) ?? events[0];
  const reviewEvent = panel === 'evidence' && channel === 'prediction' && selected?.source_type === 'PREDICTION'
    ? selected : undefined;
  const sampleScope = 'Mẫu ' + sampleId + ' · tập kiểm định';
  const researchModels = {candidate: overview.data?.candidate, candidate_ra04: overview.data?.candidate_ra04,
    candidate_ra05: overview.data?.candidate_ra05};
  const modelControls = <label className="ra-model-select">Mô hình và góc nhìn đầu vào
    <select value={model} onChange={event => updateModel(event.target.value as ModelChoice)}>
      {models.filter(choice => !(choice in researchModels) || model === choice
        || researchModels[choice as keyof typeof researchModels]?.status === 'AVAILABLE')
        .map(choice => <option value={choice} key={choice}>{modelLabel[choice]}
          {choice === 'masked_mean_pair' && ' · RA-02 mặc định'}
          {choice in researchModels && !researchModels[choice as keyof typeof researchModels] && ' · chưa khả dụng'}
        </option>)}
    </select>
  </label>;
  const candidateDetails = model in researchModels && data?.model.qualification
    ? <p className="ra-note">Ứng viên được chọn trên tập phát triển. Phạm vi hiển thị gồm {number(data.model.sample_count)} clip kiểm định. Phiên bản <code>{data.model.revision}</code>.</p>
    : null;
  const reviewGuidance = 'Mô hình thử nghiệm. Điểm mô hình chưa được hiệu chuẩn.';

  return <div className="ra-workspace">
    <nav className="sub-navigation ra-panels" aria-label="Khám phá RetailAction">
      {panels.map(([id, label]) => <button type="button" key={id} className={id === panel ? 'active' : ''}
        aria-current={id === panel ? 'page' : undefined} onClick={() => setPanel(id)}>{label}</button>)}
    </nav>
    {panel === 'overview' && (overview.isPending ? <Loading label="Đang tải tổng quan RetailAction…"/> :
      overview.isError ? <ErrorState error={overview.error} onRetry={() => void overview.refetch()}/> :
      <OverviewPanel overview={overview.data} openEvidence={() => setPanel('evidence')}/>)}

    {panel !== 'overview' && <SamplePicker sampleId={sampleId} onSample={updateSample}/>}
    {panel !== 'overview' && (sample.isPending ? <Loading label="Đang tải bằng chứng của mẫu…"/> :
      sample.isError ? <ErrorState error={sample.error} onRetry={() => void sample.refetch()}/> :
      !data ? <Empty title="Chưa có bằng chứng"/> : <>
        {panel === 'evidence' && <Section title={'Mẫu ' + sampleId} description="Tập kiểm định · RetailAction · video thực (real)">
          <div className="ra-body ra-evidence">
            <div className="ra-evidence-toolbar">
              <div className="sub-navigation ra-channels" role="group" aria-label="Loại bằng chứng">
                {(['annotation', 'prediction'] as const).map(kind => <button type="button" key={kind} aria-pressed={kind === channel}
                  className={kind === channel ? 'active ra-contact--' + kind : ''} onClick={() => showEvidence(kind)}>{channelLabel[kind]}</button>)}
              </div>
              {channel === 'prediction' && <>{modelControls}{candidateDetails}</>}
            </div>
            {channel === 'prediction' && <p className="ra-note">{data.model.status === 'AVAILABLE'
              ? reviewGuidance
              : unavailable(data.prediction.status)}</p>}
            <div className="ra-event-panel">
              <div className="ra-review-heading">
                <h3>{channelLabel[channel]}</h3>
                {reviewEvent && <Button variant="ghost" type="button" onClick={() => {
                  document.getElementById('ra-human-review')?.focus();
                }}>Đến phần rà soát</Button>}
              </div>
              <EventList channel={channel} result={data[channel]} events={events} selected={selected} modelTask={data.model.task} choose={event => showEvidence(channel, event)}/>
            </div>
            <PairPlayer key={sampleId + ':' + model} sample={data} event={selected} channel={channel} eventSelection={eventSelection}/>
            {reviewEvent && <HumanReview key={sampleId + ':' + model + ':' + reviewEvent.event_id}
              sample={sampleId} model={model} event={reviewEvent} refreshEvidence={() => void sample.refetch()}/>}
          </div>
        </Section>}
        {panel === 'comparison' && <>
          <Section title="Cùng mẫu, hai nguồn kết quả" description={sampleScope + ' · nhãn và thao tác dự đoán.'}>
            <div className="ra-body">
              {modelControls}
              {candidateDetails}
              <p className="ra-note">Xem loại thao tác, khoảng và điểm chạm khi nguồn cung cấp. Điểm mô hình chưa được hiệu chuẩn.</p>
            </div>
          </Section>
          <div className="ra-columns">
            {(['annotation', 'prediction'] as const).map(kind => <Section key={kind} title={channelLabel[kind]}
              description={kind === 'annotation' ? 'Nhãn do nhà phát hành cung cấp.' : 'Đầu ra từ mô hình thử nghiệm.'}
              action={<Status tone={data[kind].status === 'AVAILABLE' ? 'neutral' : 'warning'}>{data[kind].status === 'AVAILABLE' ? 'Có dữ liệu' : 'Chưa khả dụng'}</Status>}>
              <div className="ra-body">
                <EventList channel={kind} result={data[kind]} events={channelEvents(kind, data[kind])} modelTask={data.model.task} choose={event => showEvidence(kind, event)}/>
                <Button onClick={() => showEvidence(kind)}>Mở góc nhìn<ArrowRight size={15}/></Button>
              </div>
            </Section>)}
          </div>
          <ComparisonMetrics evaluation={overview.data?.evaluation} selectedModel={model}/>
        </>}
        {panel === 'analytics' && <>
          <HumanReviewAnalytics sample={sampleId} model={model} modelControls={modelControls}
            openEvidence={() => showEvidence('prediction')}/>
          <div className="ra-columns">
            <SummaryCard summary={overview.data?.analytics?.annotation} channel="annotation" scope="Toàn bộ tập kiểm định (validation)"/>
            <SummaryCard summary={overview.data?.analytics?.prediction} channel="prediction" scope="Toàn bộ tập kiểm định (validation) · mô hình hai góc nhìn"/>
          </div>
          <div className="ra-columns">
            <SummaryCard summary={data.analytics?.annotation} channel="annotation" scope={sampleScope} openEvidence={() => showEvidence('annotation')}/>
            <SummaryCard summary={data.analytics?.prediction} channel="prediction" scope={sampleScope + ' · ' + modelLabel[model].toLowerCase()} openEvidence={() => showEvidence('prediction')}/>
          </div>
        </>}
      </>)}
  </div>;
}
