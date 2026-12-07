import { ArrowRight, FileCheck2, FlaskConical, Package, ShieldCheck } from 'lucide-react';
import type { SourceMode } from './types-ui';
import { Button, Section, Status } from './ui/primitives';
import './product-flow.css';

type Props = {mode:SourceMode; onNavigate:(route:string)=>void; onSimulation:()=>void};

export function ProductEntry({onNavigate}:Pick<Props,'onNavigate'>) {
  return <section className="product-entry" aria-label="Luồng sử dụng SmartStore">
    <div><h2>Từ quan sát đến phương án vận hành</h2><p>Kiểm tra bán hàng và tồn kho trong mô phỏng. Mở video nghiên cứu riêng để xem và rà soát hành vi.</p></div>
    <div className="button-row"><Button onClick={()=>onNavigate('retailaction')}><FlaskConical size={16}/>Xem hành vi qua video</Button><Button onClick={()=>onNavigate('whatif')}>Thử phương án vận hành<ArrowRight size={16}/></Button></div>
  </section>;
}

export function ProductFlow({mode,onNavigate,onSimulation}:Props) {
  if(mode==='RETAIL_PILOT')return <Section title="Chuẩn bị kết nối cửa hàng thật" description="Pilot chưa có nguồn dữ liệu đủ điều kiện. Chưa tổng hợp chỉ số vận hành.">
    <ul className="product-requirements"><li>Video camera và quyền sử dụng tại cùng cửa hàng.</li><li>Mặt bằng, vùng quan tâm và calibration cùng địa điểm nếu cần phân tích không gian.</li><li>Sổ POS, tồn kho, SKU và khoảng thời gian có thể đối chiếu.</li></ul>
    <div className="button-row"><Button variant="primary" onClick={()=>onNavigate('setup')}>Xem checklist kết nối</Button><Button onClick={onSimulation}>Xem nghiệp vụ trong mô phỏng</Button></div>
  </Section>;
  return <div className="product-flow">
    <section className="product-intro"><Status tone="neutral">RESEARCH · RetailAction · video thực</Status><h2>Quan sát và rà soát từng tương tác</h2><p>SmartStore hỗ trợ quản lý đọc bằng chứng camera và cân nhắc phương án vận hành. Video nghiên cứu và nghiệp vụ mô phỏng giữ nguồn dữ liệu riêng.</p><Button variant="primary" onClick={()=>onNavigate('retailaction')}>Mở video và dự đoán AI<ArrowRight size={17}/></Button></section>
    <Section title="Bạn có thể làm gì?" description="Chọn workflow phù hợp với nguồn dữ liệu đang có.">
      <div className="product-workflow-row"><FlaskConical aria-hidden size={21}/><div><h3>Xem bằng chứng hành vi</h3><p>Chọn mẫu, xem hai góc nhìn, timeline và điểm tiếp xúc. Ghi nhận Confirmed, Rejected hoặc Uncertain trong kênh review riêng.</p><small>AI vẫn là thử nghiệm. Take không có nghĩa là đã mua hàng.</small></div><Button onClick={()=>onNavigate('retailaction')}>Xem và rà soát<ArrowRight size={15}/></Button></div>
      <div className="product-workflow-row"><Package aria-hidden size={21}/><div><h3>Thử nghiệp vụ cửa hàng</h3><p>Xem sổ bán, tồn kho, dự báo và so sánh phương án thêm quầy, bố trí hoặc lịch nhập hàng bằng fixture mô phỏng.</p><small>Nguồn synthetic độc lập với RetailAction; chưa đo hiệu quả tại cửa hàng thật.</small></div><Button onClick={onSimulation}>Chuyển sang mô phỏng<ArrowRight size={15}/></Button></div>
      <div className="product-workflow-row"><ShieldCheck aria-hidden size={21}/><div><h3>Chuẩn bị spatial và pilot</h3><p>RetailAction chưa có mặt bằng, calibration, tracking liên tục hoặc POS cùng site. Cần bổ sung các nguồn này trước khi kết nối.</p></div><Button onClick={()=>onNavigate('quality')}>Xem yêu cầu dữ liệu<FileCheck2 size={15}/></Button></div>
    </Section>
    <p className="product-scope-note">Thống kê review chỉ áp dụng cho các mẫu và model đã chọn. Điểm AI chưa được calibration; không suy thành xác suất mua, doanh thu hoặc KPI toàn cửa hàng. Các không gian nghiên cứu lịch sử được giữ riêng trong bộ chọn nguồn.</p>
  </div>;
}
