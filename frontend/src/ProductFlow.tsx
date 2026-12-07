import { ArrowRight, FileCheck2, FlaskConical, Package } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import type { SourceMode } from './types-ui';
import { Button, Section, number } from './ui/primitives';
import { defaultRetailActionSelection, modelLabel, type RetailActionSelection } from './retailaction/contract';
import { reviewSummaryQuery } from './retailaction/HumanReviewPanel';
import { retailOverviewQuery, retailSampleQuery } from './retailaction/queries';
import './product-flow.css';

type Props = {
  mode: SourceMode;
  onNavigate: (route: string) => void;
  onSimulation: () => void;
  selection?: RetailActionSelection;
  onOpenRetailEvidence?: () => void;
};

export function ProductEntry({onNavigate}:Pick<Props,'onNavigate'>) {
  return <section className="product-entry" aria-label="Luồng sử dụng SmartStore">
    <div><h2>Từ quan sát đến phương án vận hành</h2><p>Kiểm tra bán hàng và tồn kho trong mô phỏng. Mở video nghiên cứu riêng để xem và rà soát hành vi.</p></div>
    <div className="button-row"><Button onClick={()=>onNavigate('retailaction')}><FlaskConical size={16}/>Xem hành vi qua video</Button><Button onClick={()=>onNavigate('whatif')}>Thử phương án vận hành<ArrowRight size={16}/></Button></div>
  </section>;
}

export function ProductFlow({mode,onNavigate,onSimulation,selection,onOpenRetailEvidence}:Props) {
  if(mode==='RETAIL_PILOT')return <Section title="Chuẩn bị kết nối cửa hàng thật" description="Pilot chưa có nguồn dữ liệu đủ điều kiện. Chưa tổng hợp chỉ số vận hành.">
    <ul className="product-requirements"><li>Video camera và quyền sử dụng tại cùng cửa hàng.</li><li>Mặt bằng, vùng quan tâm và calibration cùng địa điểm nếu cần phân tích không gian.</li><li>Sổ POS, tồn kho, SKU và khoảng thời gian có thể đối chiếu.</li></ul>
    <div className="button-row"><Button variant="primary" onClick={()=>onNavigate('setup')}>Xem checklist kết nối</Button><Button onClick={onSimulation}>Xem nghiệp vụ trong mô phỏng</Button></div>
  </Section>;
  return <ResearchOverview selection={selection ?? defaultRetailActionSelection}
    openEvidence={onOpenRetailEvidence ?? (()=>onNavigate('retailaction'))}
    openReadiness={()=>onNavigate('quality')} openSimulation={onSimulation}/>;
}

function ResearchOverview({selection, openEvidence, openReadiness, openSimulation}: {
  selection: RetailActionSelection; openEvidence: () => void; openReadiness: () => void; openSimulation: () => void;
}) {
  const {sampleId, model} = selection;
  const overview = useQuery(retailOverviewQuery);
  const sample = useQuery(retailSampleQuery(sampleId, model));
  const ready = sample.data?.prediction.status === 'AVAILABLE';
  const summary = useQuery({...reviewSummaryQuery(model, sampleId), enabled: ready});
  const availableViews = sample.data && Object.values(sample.data.views).filter(view => view.video_url).length;
  const refresh = () => {
    void overview.refetch();
    void sample.refetch();
    if (ready) void summary.refetch();
  };
  return <div className="product-flow">
    <section className="product-intro">
      <h2>Quan sát và rà soát tương tác</h2>
      <p>RetailAction cung cấp video thực để đối chiếu dự đoán AI theo từng mẫu kiểm định.</p>
      <Button variant="primary" onClick={openEvidence}>Mở bằng chứng mẫu {sampleId}<ArrowRight size={17}/></Button>
    </section>
    <Section title="Mẫu đang xem" description={'RetailAction · Mẫu ' + sampleId + ' · Nghiên cứu'}>
      <dl className="product-research-facts">
        <div><dt>Mô hình đang chọn</dt><dd>{modelLabel[model]}{model === 'masked_mean_pair' ? ' · RA-02 mặc định' : ''}</dd></div>
        <div><dt>Video của mẫu</dt><dd>{availableViews === undefined ? '—' : number(availableViews) + ' / 2 góc nhìn'}</dd></div>
        <div><dt>Tập kiểm định</dt><dd>{overview.data ? number(overview.data.counts.validation) + ' mẫu' : '—'}</dd></div>
      </dl>
      {overview.isPending || sample.isPending || (ready && summary.isPending)
        ? <p className="product-overview-message" role="status">Đang tải dữ liệu của mẫu…</p>
        : overview.isError || sample.isError || (ready && summary.isError)
        ? <div className="product-overview-message"><p role="status">Chưa tải đủ dữ liệu của mẫu.</p><Button onClick={refresh}>Tải lại</Button></div>
        : !ready ? <p className="product-overview-message">Chưa có dự đoán khả dụng cho mẫu và mô hình đã chọn.</p>
        : summary.data && <div className="product-overview-message">
          <h3>Rà soát dự đoán trong mẫu</h3>
          <p>{summary.data.ai_event_count
            ? number(summary.data.reviewed_event_count) + ' / ' + number(summary.data.ai_event_count) + ' sự kiện AI có bản ghi rà soát.'
            : 'Mẫu này chưa có sự kiện AI để rà soát.'}</p>
          {summary.data.ai_event_count > 0 && <dl className="product-review-counts">
            <div><dt>Chờ rà soát</dt><dd>{number(summary.data.status_counts.PENDING)}</dd></div>
            <div><dt>Đã xác nhận</dt><dd>{number(summary.data.status_counts.CONFIRMED)}</dd></div>
            <div><dt>Đã bác bỏ</dt><dd>{number(summary.data.status_counts.REJECTED)}</dd></div>
            <div><dt>Chưa chắc</dt><dd>{number(summary.data.status_counts.UNCERTAIN)}</dd></div>
          </dl>}
        </div>}
    </Section>
    <section className="product-next-steps" aria-label="Nguồn dữ liệu và bước tiếp theo">
      <p>Điểm mô hình chưa được hiệu chuẩn. Rà soát phục vụ đối chiếu các clip đã chọn. Thao tác lấy sản phẩm chưa xác định giao dịch mua.</p>
      <div className="button-row">
        <Button onClick={openReadiness}>Xem yêu cầu kết nối dữ liệu<FileCheck2 size={15}/></Button>
        <Button onClick={openSimulation}><Package size={15}/>Chuyển sang mô phỏng</Button>
      </div>
    </section>
  </div>;
}
