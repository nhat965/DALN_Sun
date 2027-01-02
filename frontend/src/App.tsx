import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Clock3, Download, FileCheck2, Search, ShieldCheck, X } from 'lucide-react';
import { api, sameStoreScope } from './api';
import { AppShell } from './AppShell';
import { ProductOverview } from './ProductOverview';
import { ProductFlow } from './ProductFlow';
import { defaultRetailActionSelection, type RetailActionSelection } from './retailaction/contract';
import { RetailActionWorkspace, retailOverviewQuery } from './retailaction/RetailActionWorkspace';
import { usePlayback } from './playback/usePlayback';
import { researchFrameTimes } from './playback/research';
import type { ResearchDataset } from './citic';
import type { Evidence, Selection, SourceMode, WorkspaceProps } from './types-ui';
import { ConfiguredTwin } from './business/StoreSetup';
import { Button, Empty, ErrorState, Loading, Status } from './ui/primitives';
import { decisionRoute, initialAnalytics, initialResearch, knownRoute, makeWorkspaceUrl, readWorkspace, researchDatasetFor,
  type Camera, type DecisionKind, type WorkspaceContext } from './workspaceContext';
import './workspace.css';

// These routes also import Three.js via floor plans and heatmaps. Leave the
// renderer out of a plain inventory launch until a map or related view opens.
const SpatialWorkspace = lazy(() => import('./scene/SpatialWorkspace').then(m => ({ default: m.SpatialWorkspace })));
const CameraWorkspace = lazy(() => import('./scene/CameraWorkspace').then(m => ({ default: m.CameraWorkspace })));
const BusinessWorkspace = lazy(() => import('./business/Business').then(m => ({ default: m.BusinessWorkspace })));
const BehaviorWorkspace = lazy(() => import('./business/BehaviorWorkspace').then(m => ({ default: m.BehaviorWorkspace })));
const RetailWorkspace = lazy(() => import('./business/RetailWorkspace').then(m => ({ default: m.RetailWorkspace })));
const ScenarioWorkspace = lazy(() => import('./Scenario').then(m => ({ default: m.ScenarioWorkspace })));
const DecisionWorkspace = lazy(() => import('./business/DecisionWorkspace').then(m => ({ default: m.DecisionWorkspace })));
const ReconstructedTwin = lazy(() => import('./scene/ReconstructedTwin').then(m => ({ default: m.ReconstructedTwin })));
const SemanticTwin = lazy(() => import('./scene/SemanticTwin').then(m => ({ default: m.SemanticTwin })));
const Studio = lazy(() => import('./scene/Studio').then(m => ({ default: m.Studio })));

const RetailIntelligence = lazy(() => import('./intelligence/RetailIntelligence'));

function InventoryEntry({ onTabChange }: { onTabChange: (tab: string) => void }) {
  // Mount the ledger as soon as the module resolves. Its data queries should
  // not wait for a Suspense fallback to finish showing on a direct launch.
  const module = useQuery({
    queryKey: ['inventory-workspace'], queryFn: () => import('./intelligence/inventory/InventoryTwin'),
    staleTime: Infinity, retry: false,
  });
  if (module.isError) return <Empty title="Chưa mở được màn hình tồn kho"
    description="Kiểm tra máy chủ SmartStore và bản dựng giao diện."
    action={<Button onClick={() => window.location.reload()}>Tải lại ứng dụng</Button>}/>;
  const InventoryTwin = module.data?.default;
  return InventoryTwin ? <InventoryTwin onTabChange={onTabChange}/> : <Loading label="Đang mở sổ tồn kho…"/>;
}

const titles: Record<string, string> = {
  overview: 'Tổng quan', twin: 'Digital Twin', camera: 'Camera', customers: 'Khách hàng',
  'twin-reconstructed': 'Digital Twin · Site03 tái dựng',
  'twin-studio': 'SmartStore Studio',
  'twin-semantic': 'Digital Twin · Showroom Site03',
  behavior: 'Phân tích hiện diện', sales: 'Bán hàng', retail: 'Phân tích kinh doanh', inventory: 'Tồn kho',
  operations: 'Vận hành', recommendations: 'Đề xuất', whatif: 'Thử phương án', setup: 'Cấu hình cửa hàng',
  intelligence: 'Rủi ro hết hàng',
  'inventory-twin': 'Quản lý tồn kho thông minh',
  quality: 'Chất lượng dữ liệu', research: 'Nghiên cứu', retailaction: 'Hành vi tương tác',
};
const businessRoutes = ['sales', 'retail', 'inventory', 'operations'];
const researchPanels = ['twin', 'camera', 'research', 'retailaction'];
const isSourceRoute = (route: string) => ['research', 'retailaction', 'intelligence', 'inventory-twin', 'twin-reconstructed', 'twin-semantic'].includes(route);
const pageKey = (route: string) => route.startsWith('what-if-') ? 'whatif' : route === 'twin-config' ? 'twin' : route;

function withSelection(view: WorkspaceContext, selection: Selection): WorkspaceContext {
  if (view.mode === 'RESEARCH' && view.dataset === 'citic' && selection?.kind === 'camera' &&
      (selection.id === 'HallSeg' || selection.id === 'HallWide')) {
    if (view.research.camera === selection.id) return { ...view, selected: selection };
    return { ...view, research: { ...initialResearch, camera: selection.id }, selected: selection };
  }
  if (view.mode !== 'SIMULATION') return { ...view, selected: selection };
  const analytics = { ...view.analytics };
  if (selection?.kind === 'sku') analytics.sku = selection.id;
  if (selection?.kind === 'zone') {
    if (analytics.zone !== selection.id) analytics.sku = '';
    analytics.zone = selection.id;
  }
  if (!selection && view.selected?.kind === 'zone') analytics.zone = '';
  if (!selection && view.selected?.kind === 'sku') analytics.sku = '';
  return { ...view, analytics, selected: selection };
}

export function App() {
  const [view, setView] = useState(() => readWorkspace(new URL(location.href)));
  const live = useRef(view);
  const lastHref = useRef(location.href);
  const [historyVersion, setHistoryVersion] = useState(0);
  const searchDialog = useRef<HTMLDialogElement>(null);
  const evidenceDialog = useRef<HTMLDialogElement>(null);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [search, setSearch] = useState('');
  const [retailSelection, setRetailSelection] = useState<RetailActionSelection>(defaultRetailActionSelection);
  const [retailPanel, setRetailPanel] = useState<'overview' | 'evidence'>('overview');
  const query = useQueryClient();
  const reduced = useReducedMotion();
  const { mode, route, selected, analytics, research: researchContext } = view;
  const key = pageKey(route);
  const normal = mode === 'SIMULATION';
  const retailAction = route === 'retailaction';
  const intelligence = route === 'intelligence';
  const inventoryTwin = route === 'inventory-twin';
  const queryParams = new URLSearchParams(location.search);
  const [inventoryTab, setInventoryTab] = useState(() => queryParams.get('iv.tab') ?? 'overview');
  const photoReview = inventoryTwin && inventoryTab === 'shelf';
  const exercise = inventoryTwin && inventoryTab === 'exercise';
  const spatialTwin = inventoryTwin && inventoryTab === 'twin';
  const siteReview = inventoryTwin && inventoryTab === 'shopmap';
  const motionReview = inventoryTwin && inventoryTab === 'motion';
  const localCapture = inventoryTwin && inventoryTab === 'capture';
  const pilotCollection = inventoryTwin && inventoryTab === 'collect';
  const apparel = inventoryTwin && inventoryTab === 'apparel';
  const pickup = inventoryTwin && inventoryTab === 'pickup';
  const intraday = inventoryTwin && inventoryTab === 'intraday';
  const commercial = inventoryTwin && inventoryTab === 'commercial';
  const hourly = inventoryTwin && inventoryTab === 'policy';
  const planning = inventoryTwin && inventoryTab === 'simulation';
  const morning = intelligence && queryParams.get('morning') === 'v3' && !queryParams.has('allocation');
  const researchDataset = view.dataset ?? 'site03';
  const legacyResearch = mode === 'RESEARCH' && view.dataset !== undefined;

  function commit(next: WorkspaceContext, navigate = false) {
    const url = makeWorkspaceUrl(new URL(location.href), next);
    if (url.href !== location.href) {
      if (navigate) history.pushState(null, '', url);
      else history.replaceState(null, '', url);
    }
    lastHref.current = url.href;
    live.current = next;
    setView(next);
    if (navigate) {
      evidenceDialog.current?.close();
      setEvidence(null);
      window.scrollTo({ top: 0 });
    }
  }

  useEffect(() => {
    const restore = () => {
      if (lastHref.current === location.href) return;
      lastHref.current = location.href;
      const next = readWorkspace(new URL(location.href));
      live.current = next;
      setView(next);
      setHistoryVersion(count => count + 1);
      evidenceDialog.current?.close();
      setEvidence(null);
    };
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (!searchDialog.current?.open) searchDialog.current?.showModal();
      }
    };
    window.addEventListener('popstate', restore);
    window.addEventListener('hashchange', restore);
    window.addEventListener('keydown', shortcut);
    return () => {
      window.removeEventListener('popstate', restore);
      window.removeEventListener('hashchange', restore);
      window.removeEventListener('keydown', shortcut);
    };
  }, []);

  function navigate(nextRoute: string, selection?: Selection) {
    const current = live.current;
    const nextMode = isSourceRoute(nextRoute) ? 'RESEARCH' : current.mode;
    const isolated = nextMode === current.mode ? current : readWorkspace(new URL('?source=' + nextMode, location.href));
    const dataset = nextMode === 'RESEARCH' ? researchDatasetFor(nextRoute, isolated.dataset) : undefined;
    let target: WorkspaceContext = { ...isolated, route: nextRoute, mode: nextMode, dataset, invalid: false };
    if (nextMode === 'RESEARCH' && dataset !== isolated.dataset) {
      target = { ...target, research: { ...initialResearch }, selected: null };
    }
    if (selection !== undefined) target = withSelection(target, selection);
    if (normal && current.route === 'overview' && nextRoute.startsWith('what-if-')) {
      target = { ...target, analytics: { ...target.analytics, layout: 'fixture', revision: undefined } };
    }
    commit(target, true);
  }

  function changeSource(nextMode: SourceMode) {
    const current = live.current;
    if (current.mode === nextMode) return;
    const keep = current.route === 'retail' || pageKey(current.route) === 'whatif';
    const fresh = readWorkspace(new URL('?source=' + nextMode, location.href));
    commit({ ...fresh, route: keep ? current.route : 'overview' }, true);
  }

  function openResearch(dataset: ResearchDataset, nextRoute: 'twin' | 'twin-reconstructed' | 'twin-semantic' | 'behavior' | 'camera' | 'research') {
    const current = live.current;
    const fresh = current.mode === 'RESEARCH' ? current : readWorkspace(new URL('?source=RESEARCH', location.href));
    const sameDataset = fresh.dataset === dataset;
    commit({ ...fresh, dataset, mode: 'RESEARCH', route: nextRoute, invalid: false,
      research: sameDataset ? fresh.research : { ...initialResearch }, selected: sameDataset ? fresh.selected : null }, true);
  }

  const changeDataset = (dataset: ResearchDataset) => {
    const active = live.current.route;
    const target = active === 'camera' || active === 'twin' || active === 'behavior' ? active : 'research';
    openResearch(dataset, target);
  };

  const applyAnalytics = (next: typeof analytics) => {
    const current = live.current;
    const old = current.selected;
    const selection: Selection = old?.kind === 'zone' && next.zone ? { kind: 'zone', id: next.zone, source: 'synthetic' }
      : next.sku ? { kind: 'sku', id: next.sku, source: 'synthetic' }
      : next.zone ? { kind: 'zone', id: next.zone, source: 'synthetic' } : null;
    const decisions = current.analytics.sku !== next.sku ? { ...current.decisions, inventory: undefined } : current.decisions;
    commit({ ...current, analytics: next, selected: selection, decisions, invalid: false });
  };

  const applyResearch = (next: typeof researchContext) => {
    const current = live.current;
    const previous = current.research;
    const selection: Selection = { kind: 'camera', id: next.camera, source: 'real' };
    commit({ ...current, dataset: 'citic', research: next.camera === previous.camera ? next : { ...next, frame: 0 },
      selected: selection, invalid: false });
  };

  const setSelected = (selection: Selection) => {
    const current = live.current;
    const next = withSelection(current, selection);
    if (current.mode === 'SIMULATION' && current.analytics.sku !== next.analytics.sku) {
      next.decisions = { ...next.decisions, inventory: undefined };
    }
    commit(next);
  };

  const store = useQuery({ queryKey: ['store', 'context'], queryFn: ({ signal }) => api.context(signal), enabled: normal });
  const command = useQuery({ queryKey: ['store', 'command'], queryFn: ({ signal }) => api.command(signal), enabled: normal });
  const geometry = useQuery({ queryKey: ['store', 'geometry'], queryFn: ({ signal }) => api.geometry(signal), enabled: normal });
  const spatial = useQuery({ queryKey: ['store', 'spatial'], queryFn: ({ signal }) => api.spatial(signal), enabled: normal });
  const site03 = useQuery({ queryKey: ['research-site03'], queryFn: ({ signal }) => api.site03(signal), enabled: legacyResearch && view.dataset === 'site03' });
  const citic = useQuery({ queryKey: ['research-citic'], queryFn: ({ signal }) => api.citic(signal), enabled: legacyResearch && view.dataset === 'citic' });
  const retailOverview = useQuery({ ...retailOverviewQuery, enabled: mode === 'RESEARCH' && !intelligence && !inventoryTwin && (retailAction || !legacyResearch) });
  const context = normal ? store.data : undefined;
  const cmd = normal ? command.data : undefined;
  const geo = normal ? geometry.data : undefined;
  const paths = normal ? spatial.data : undefined;
  const activeSource = !legacyResearch ? undefined : view.dataset === 'citic' ? citic.data : site03.data;
  const researchTimes = useMemo(() => researchFrameTimes(activeSource?.status === 'AVAILABLE' ? activeSource.timeline : undefined), [activeSource]);
  const playback = usePlayback({ sourceKey: mode + '/' + (normal ? context?.scope.clockId ?? 'pending' : researchDataset),
    start: normal ? context?.scope.startSeconds ?? 0 : 0, end: normal ? context?.scope.endSeconds ?? 0 : researchTimes.at(-1) ?? 0,
    timestamps: mode === 'RESEARCH' ? researchTimes : undefined, stepSeconds: 1, initialSpeed: 1 });
  const mismatch = context && cmd && geo && paths && !sameStoreScope(context.scope, cmd.scope, geo.scope, paths.scope);
  const error = store.error || command.error || geometry.error || spatial.error ||
    (mismatch ? new Error('Nguồn mặt bằng, hoạt động hoặc thời gian không tương thích.') : undefined);
  const props: WorkspaceProps = {
    researchDataset, onResearchDatasetChange: changeDataset, binWindow: view.bin,
    onWindowChange: bin => commit({ ...live.current, bin }), playback, playhead: playback.time, onPlayheadChange: playback.seek,
    context, command: cmd, geometry: geo, spatial: paths, selected, onSelect: setSelected, mode, onNavigate: navigate, onEvidence: setEvidence,
  };

  const decisionKind: DecisionKind = route.endsWith('inventory') ? 'inventory' : route.endsWith('layout') ? 'layout'
    : route.endsWith('staffing') ? 'staffing' : route.endsWith('checkout') ? 'checkout'
      : selected?.kind === 'sku' && route !== 'whatif' ? 'inventory' : 'checkout';
  const decision = key === 'whatif' && !route.startsWith('what-if-replay-');
  const behavior = key === 'behavior' || key === 'customers' && !normal;

  function openBehaviorTwin(camera: Camera | null, frame: number) {
    const current = live.current;
    if (!camera) {
      playback.seek(frame);
      navigate(current.analytics.layout === 'saved' ? 'twin-config' : 'twin');
      return;
    }
    commit({ ...current, mode: 'RESEARCH', dataset: 'citic', route: 'twin',
      research: { ...current.research, camera, frame }, selected: { kind: 'camera', id: camera, source: 'real' } }, true);
  }

  function openTwinBehavior(camera: Camera, frame?: number) {
    const current = live.current;
    const from = { ...current, mode: 'RESEARCH' as const, dataset: 'citic' as const,
      research: { ...current.research, camera, frame: frame ?? current.research.frame },
      selected: { kind: 'camera' as const, id: camera, source: 'real' as const } };
    if (frame !== undefined) commit(from);
    commit({ ...from, route: 'behavior' }, true);
  }

  function openDecisionSource(nextRoute: string, selection?: { sku?: string; zone?: string }) {
    const current = live.current;
    let target: WorkspaceContext = { ...current, route: nextRoute, invalid: false };
    if (current.mode === 'SIMULATION') {
      if (['retail', 'behavior', 'twin'].includes(nextRoute)) target.analytics = { ...initialAnalytics };
      if (selection?.sku) target = withSelection(target, { kind: 'sku', id: selection.sku, source: 'synthetic' });
      if (selection?.zone) target = withSelection(target, { kind: 'zone', id: selection.zone, source: 'synthetic' });
    }
    commit(target, true);
  }

  const sourceEvidence: Evidence = normal ? {
    title: 'Nguồn cửa hàng mô phỏng', source: 'R11/R12/R13', classification: 'synthetic',
    summary: 'Hành trình và biên lai là nguồn tổng hợp độc lập. Tồn kho dùng mốc 240 giây. Lịch dự báo theo ngày nghiệp vụ riêng.',
    scope: context?.scope, raw: { scope: context?.scope, sources: context?.sources, limits: context?.limitedBy },
  } : photoReview ? {
    title: 'Chú thích trên ảnh kệ', classification: 'real', source: 'AgriShelf v4 · Jano, Kharbeche, Hamila · CC BY 4.0',
    summary: 'Vị trí do tác giả đánh dấu trong ảnh công khai. Chưa có liên kết đến cửa hàng, mặt bằng hoặc SKU.',
    facts: [{ label: 'Phạm vi', value: 'Kiểm tra chú thích. Không dùng làm số tồn hoặc tín hiệu kệ trống.' }],
  } : pilotCollection ? {
    title:'Chuẩn bị pilot',source:'Biểu mẫu trống và số liệu tự khai',
    summary:'Chỉ kiểm tra số liệu tổng hợp. Chưa đọc hồ sơ, camera hoặc giao dịch của cửa hàng.',
    facts:[{label:'Quyền',value:'Cần thẩm định độc lập trước khi tiếp nhận dữ liệu.'}],
  } : motionReview ? {
    title:'ShopMap · Góc quay thực',classification:'reconstructed',source:'Video công khai · Mỗi đoạn một hệ tọa độ',
    summary:'So sánh cách ghép 5 đến 20 ảnh, xem tư thế tương đối và độ nhất quán giữa các góc quay.',
    facts:[{label:'Phạm vi',value:'MAP_ONLY · Chưa xác minh tỷ lệ, camera hoặc liên kết cửa hàng.'}],
  } : localCapture ? {
    title:'ShopMap · Ảnh cục bộ',source:'Báo cáo người dùng chọn trên máy',
    summary:'Xem độ nét, độ chồng lấn và hình học tương đối của bộ ảnh được xử lý ngoại tuyến.',
    facts:[{label:'Phạm vi',value:'Chỉ xem · Chưa xác minh nguồn, tỷ lệ hoặc quyền liên kết với cửa hàng.'}],
  } : siteReview ? {
    title:'ShopMap · Site03',classification:'reconstructed',source:'Perceive Site03 · CC BY-NC 4.0',
    summary:'Ảnh thật, độ sâu stereo, tư thế thử nghiệm và các bản dựng cục bộ. Chưa kiểm chứng vật lý hoặc đồng bộ.',
    facts:[{label:'Phạm vi',value:'MAP_ONLY · Không có liên kết tồn kho.'}],
  } : spatialTwin ? {
    title:'Bản sao số cửa hàng R12',classification:'synthetic',source:'R12 · Kịch bản theo ngày',
    summary:'Ngày đầu lấy số dư cuối phiên R12. Các ngày tiếp theo mô phỏng vị trí, sổ hàng và quan sát. Chưa kiểm chứng vật lý.',
    facts:[{label:'Phạm vi',value:'SIMULATION_ONLY · Không dùng để đặt hàng.'}],
  } : exercise ? {
    title: 'Cửa hàng tổng hợp R12', classification: 'synthetic', source: 'R11/R12 · Hình học hiển thị R14',
    summary: 'Chỉ dùng hóa đơn, vị trí và tín hiệu mô phỏng từ cùng một phiên 240 giây. Số lượng ở cấp cửa hàng. Không có chứng cứ đồng bộ hoặc độ chính xác vật lý.',
    facts: [{ label: 'Phạm vi', value: 'SIMULATION_ONLY · Không liên kết cửa hàng công khai.' }],
  } : apparel ? {
    title: 'Mua bán theo cỡ', classification: 'real', source: 'Tayyab.1805 · Kaggle v2 · CC BY-NC-SA 4.0',
    summary: 'Chỉ nghiên cứu phi thương mại. Mã áo đã ẩn, không lưu thông tin các bên. Số mua ghi sổ chưa xác nhận hàng về hoặc tồn kho.',
    facts: [{ label: 'Phạm vi', value: 'Mức cần đầu kỳ theo cỡ chỉ áp dụng trong từng kịch bản giả định.' }],
  } : commercial ? {
    title: 'Đối chiếu nhập xuất', classification: 'real', source: 'Canadian Grain Commission · Grain Statistics Weekly 2024–2025',
    summary: 'Tệp năm theo giấy phép Open Government Licence – Canada. Bảng tuần phục vụ đối chiếu phi thương mại. Không phân phối lại tệp bảng tuần.',
    facts: [{ label: 'Phạm vi', value: 'Khối lượng ở kho cấp tỉnh. Chỉ hậu kiểm, không gắn với cửa hàng hoặc SKU bán lẻ.' }],
  } : intraday ? {
    title: 'Số dư theo phút', classification: 'real', source: 'NHI Đài Loan · Open Government Data License 1.0',
    summary: 'Hai buổi tháng 3/2020 và sáu buổi tiếp theo đến 25/04/2020. Dùng mốc lưu bản tin làm thời điểm biết gần đúng. Chỉ ước lượng khả năng bản tin sau báo 0.',
    facts: [{ label: 'Phạm vi', value: 'Phân phối theo hạn mức. Chưa có bằng chứng về giao dịch, bổ sung hoặc số lượng trên kệ.' }],
  } : pickup ? {
    title: 'Tín hiệu nhận hàng', classification: 'real', source: 'RestockCheck Open Telemetry Project · CC BY 4.0',
    summary: 'Nguồn lịch sử ghi nhận kênh nhận hàng theo giây. Kết quả mô phỏng nhịp cập nhật chỉ có trong hậu kiểm.',
    facts: [{ label: 'Phạm vi', value: 'Không có số lượng, giao dịch, dữ liệu kệ hoặc nhãn xác nhận P5.' }],
  } : hourly ? {
    title: 'Phân bổ theo giờ', classification: 'real', source: 'FreshRetailNet-LT · Dingdong-Inc · CC BY 4.0',
    summary: 'Hồi cứu trên các tuần tách theo thời gian trong tập train. Mức bán đã chuẩn hóa. Kết quả tương lai chỉ xuất hiện khi bật hậu kiểm.',
    facts: [{ label: 'Mặc định', value: 'P0 · Chưa có xác nhận độc lập cho P5D.' }],
  } : planning ? {
    title: 'Mô phỏng nhập hàng', source: 'Trạng thái chốt kỳ công khai và giả định kịch bản',
    summary: 'Set C và D dùng số tồn tại mốc chốt. Với Bhagwati, người dùng nhập tồn giả định. VN2 theo tuần dùng số dư và hàng đang chuyển do cuộc thi cung cấp. Lịch giao, nhu cầu và chi phí là giả định mô phỏng.',
    facts: [{ label: 'Phạm vi', value: 'SIMULATION_ONLY · Không tạo đơn.' }],
  } : inventoryTwin ? {
    title: 'Sổ tồn kho công khai', classification: 'real', source: 'Jimmy Smith · Nicolas Vandeput · LemeBase · Puneet (Zenodo) · CC BY 4.0',
    summary: 'Set C theo ngày, Set D theo khoảng hiệu lực, VN2 và sổ tuần của LemeBase. Bhagwati chỉ ghi lượng bán và thông số lô. Mỗi nguồn có mã cửa hàng riêng. Giả định có dữ liệu khi chốt kỳ, chưa xác minh giờ hay múi giờ thực.',
    facts: [{ label: 'Phạm vi', value: 'Nghiên cứu hồi cứu. Không tạo đơn, phân công hay liên kết với Site03.' }],
  } : morning ? {
    title: 'Phân bổ buổi sáng', classification: 'real', source: 'Dingdong-Inc · Jimmy Smith · LemeBase · CC BY 4.0',
    summary: 'Hồi cứu trên tập train FreshRetailNet-LT. Bảng tồn kho C và D được tổng hợp riêng. Chưa có xác nhận tại cửa hàng thực địa.',
    facts: [{ label: 'Phạm vi', value: 'RESEARCH_ONLY' }],
  } : intelligence ? {
    title: 'FreshRetailNet-50K', classification: 'real', source: 'Dingdong-Inc · CC BY 4.0',
    summary: 'Nghiên cứu lịch sử từ các tổng hợp theo giờ. Mức bán đã chuẩn hóa. Nhãn của nhà phát hành chỉ cho biết trạng thái hàng, không cho biết lượng tồn hoặc thời điểm nhập hàng.',
    facts: [{ label: 'Phạm vi', value: 'PUBLIC RESEARCH DATA · DIAGNOSTIC' },
      { label: 'Giới hạn', value: 'NOT VALIDATED FOR REAL-STORE OPERATIONS' }],
  } : mode === 'RESEARCH' ? {
    title: view.dataset === 'citic' ? 'CITIC Capture 3 · Sảnh HA' : view.dataset === 'site03' ? 'Nghiên cứu Site03' : 'Nguồn nghiên cứu độc lập',
    classification: 'real', source: view.dataset === 'citic' ? 'CITIC-MTMC' : undefined,
    summary: 'Phát lại offline. Các quỹ đạo dự đoán chỉ có ý nghĩa trong camera và đoạn ghi hình tương ứng. Mỗi site có phạm vi và độ phủ riêng.',
  } : { title: 'Cửa hàng pilot chưa kết nối', source: 'Đăng ký pilot',
    summary: 'Cần nguồn camera, mặt bằng, POS và quyền sử dụng cùng cửa hàng trước khi tổng hợp.', raw: { status: 'NOT_CONNECTED' } };
  useEffect(() => {
    if (evidence && evidenceDialog.current && !evidenceDialog.current.open) evidenceDialog.current.showModal();
  }, [evidence]);

  let content;
  if (!knownRoute(route)) {
    content = <Empty title="Không tìm thấy màn hình" description="Liên kết có thể đã cũ hoặc chưa đầy đủ."
      action={<Button variant="primary" onClick={() => navigate('overview')}>Về tổng quan</Button>}/>;
  } else if (key === 'overview') {
    content = <ProductOverview mode={mode} onNavigate={navigate} onOpenResearch={openResearch}/>;
  } else if (decision) {
    content = <DecisionWorkspace mode={mode} kind={decisionKind} products={cmd?.products ?? []}
      initialSku={analytics.sku} initialZone={analytics.zone} initialLayout={analytics.layout} initialRevision={analytics.revision}
      initialOptions={view.decisions[decisionKind]} onApplied={options => {
        const current = live.current;
        const withSku = options.sku ? withSelection(current, { kind: 'sku', id: options.sku, source: 'synthetic' })
          : decisionKind === 'inventory' ? { ...current, analytics: { ...current.analytics, sku: '' },
              selected: current.selected?.kind === 'sku' ? null : current.selected } : current;
        commit({ ...withSku, decisions: { ...current.decisions, [decisionKind]: options }, invalid: false });
      }} onKind={kind => { if (kind !== decisionKind) navigate(decisionRoute(kind)); }} onSource={openDecisionSource}/>;
  } else if (key === 'retail') {
    content = <RetailWorkspace mode={mode} selection={analytics} onChange={applyAnalytics} onNavigate={navigate}
      onOpenInventory={sku => navigate('inventory', { kind: 'sku', id: sku, source: 'synthetic' })}
      onOpenReplenishment={sku => navigate('what-if-inventory', { kind: 'sku', id: sku, source: 'synthetic' })}/>;
  } else if (behavior) {
    content = mode === 'RESEARCH' && view.dataset === 'site03'
      ? <Empty title="Phân tích hiện diện chưa có cho Site03" description="Chọn nguồn CITIC Capture 3 để mở phân tích theo camera."
          action={<Button onClick={() => openResearch('citic', 'behavior')}>Mở CITIC Capture 3</Button>}/>
      : <BehaviorWorkspace mode={mode} researchContext={researchContext} retailContext={analytics}
          onResearchChange={applyResearch} onRetailChange={applyAnalytics}
          onOpenRetail={next => { applyAnalytics(next); navigate('retail'); }}
          onNavigate={navigate} onOpenTwin={openBehaviorTwin}/>;
  } else if (route === 'twin-studio') {
    content = <Studio onReview={() => openResearch('site03', 'twin-semantic')}/>;
  } else if (route === 'twin-semantic' && mode === 'RESEARCH') {
    content = <>
      <Button className="configured-twin-link" onClick={() => navigate('twin-studio')}>Mở SmartStore Studio</Button>
      <SemanticTwin onReturn={() => openResearch('site03', 'twin-reconstructed')}/>
    </>;
  } else if (route === 'twin-reconstructed' && mode === 'RESEARCH') {
    content = <>
      <Button className="configured-twin-link" onClick={() => openResearch('site03', 'twin-semantic')}>Mở showroom Site03</Button>
      <ReconstructedTwin onReturn={() => openResearch('site03', 'twin')}/>
    </>;
  } else if (inventoryTwin && mode === 'RESEARCH') {
    content = <InventoryEntry onTabChange={setInventoryTab}/>;
  } else if (intelligence && mode === 'RESEARCH') {
    content = <Suspense fallback={<Loading label="Đang mở lịch sử hàng hóa…"/>}>
      <RetailIntelligence onEvidence={setEvidence}/>
    </Suspense>;
  } else if (retailAction && mode === 'RESEARCH') {
    content = <RetailActionWorkspace overview={retailOverview} selection={retailSelection} onSelectionChange={setRetailSelection} initialPanel={retailPanel}/>;
  } else if (mode === 'RESEARCH' && !legacyResearch && !['setup', 'quality'].includes(key)) {
    content = <ProductFlow selection={retailSelection} onOpenRetailEvidence={() => { setRetailPanel('evidence'); navigate('retailaction'); }}
      mode={mode} onNavigate={navigate} onSimulation={() => changeSource('SIMULATION')}/>;
  } else if (normal && route === 'twin-config') {
    content = <ConfiguredTwin onNavigate={navigate}/>;
  } else if (normal && !['setup', 'research', 'quality'].includes(key) && (error || !context || !cmd || !geo || !paths)) {
    content = error ? <ErrorState error={error} onRetry={() => void query.invalidateQueries({ queryKey: ['store'] })}/>
      : <Loading label="Đang kiểm tra nguồn cửa hàng…"/>;
  } else if (key === 'twin' && mode !== 'RETAIL_PILOT') {
    content = <>
      <Button className="configured-twin-link" onClick={() => navigate('twin-studio')}>Mở SmartStore Studio</Button>
      {normal && <Button className="configured-twin-link" onClick={() => navigate('twin-config')}>Xem mặt bằng đã cấu hình</Button>}
      {mode === 'RESEARCH' && view.dataset === 'site03' && <>
        <Button className="configured-twin-link" onClick={() => openResearch('site03', 'twin-semantic')}>Mở showroom Site03</Button>
        <Button className="configured-twin-link" onClick={() => openResearch('site03', 'twin-reconstructed')}>Mở mặt bằng Site03 tái dựng</Button>
      </>}
      <SpatialWorkspace {...props} researchFrameIndex={view.dataset === 'citic' ? researchContext.frame : undefined}
        onOpenResearchBehavior={openTwinBehavior} onOpenZone={(destination, zone) => {
          const next = destination === 'layout' || destination === 'checkout' ? 'what-if-' + destination : destination;
          navigate(next, { kind: 'zone', id: zone, source: 'synthetic' });
        }}/>
    </>;
  } else if (key === 'camera' && mode !== 'RETAIL_PILOT') {
    content = <CameraWorkspace {...props}/>;
  } else if (key === 'whatif' && normal) {
    content = <ScenarioWorkspace {...props} initialKind={decisionKind}/>;
  } else if (!normal && !['research', 'setup', 'quality'].includes(key)) {
    content = <Empty title={mode === 'RESEARCH' ? 'Nguồn nghiên cứu chưa có dữ liệu bán lẻ' : 'Cửa hàng pilot chưa kết nối'}
      description="Mở nguồn cùng phạm vi trước khi sử dụng các chỉ số nghiệp vụ."
      action={<Button onClick={() => navigate(mode === 'RESEARCH' ? 'twin' : 'setup')}>{mode === 'RESEARCH' ? 'Mở Digital Twin' : 'Chuẩn bị kết nối'}</Button>}/>;
  } else {
    content = <BusinessWorkspace key={key} route={key} {...props}/>;
  }

  const heading = motionReview ? 'ShopMap · Góc quay thực' : localCapture ? 'ShopMap · Kiểm tra bộ ảnh' : pilotCollection ? 'Chuẩn bị pilot' : siteReview ? 'ShopMap · Tái dựng từ ảnh' : spatialTwin ? 'Bản sao số cửa hàng' : !knownRoute(route) ? 'Liên kết SmartStore' : key === 'overview'
    ? mode === 'SIMULATION' ? 'Tổng quan vận hành' : mode === 'RESEARCH' ? 'Tổng quan nghiên cứu' : 'Chuẩn bị triển khai'
    : titles[key];
  const scopedWindow = motionReview ? 'Video công khai · Chỉ xem' : localCapture ? 'Chỉ đọc trên máy' : pilotCollection ? 'Chỉ kiểm tra mô tả' : siteReview ? 'Site03 · Phi thương mại' : spatialTwin ? 'R12 · Chỉ mô phỏng' : photoReview ? 'AgriShelf · Ảnh công khai' : exercise ? 'R12 · Hình học tổng hợp' : planning ? 'Chỉ mô phỏng' :
    commercial ? 'CGC · Phi thương mại' :
    apparel ? 'CC BY-NC-SA 4.0' : intraday ? 'NHI · OGDL 1.0' : pickup ? 'Tín hiệu theo giây · UTC' : hourly ? 'LT · Hồi cứu theo giờ' : inventoryTwin ? 'Dữ liệu công khai · CC BY 4.0' : morning ? 'LT · C · D · CC BY 4.0' : intelligence ? 'FreshRetailNet-50K · CC BY 4.0' : normal && ['retail', 'behavior'].includes(key)
    ? `[${analytics.start}, ${analytics.end}) giây mô phỏng`
    : normal && key === 'whatif' && decisionKind === 'inventory' ? 'Lịch tồn theo ngày'
      : normal ? '[0, 240) giây mô phỏng' : view.dataset === 'citic' ? 'CITIC · phát lại offline' : 'Phạm vi riêng theo nguồn';
  const searchable = Object.entries(titles).filter(([id]) => mode === 'RETAIL_PILOT' ? ['overview', 'setup', 'quality', 'twin-studio'].includes(id)
    : mode === 'RESEARCH' ? ['overview', 'inventory-twin', 'intelligence', 'twin', 'twin-reconstructed', 'twin-semantic', 'twin-studio', 'camera', 'customers', 'behavior', 'research', 'retailaction', 'setup', 'quality'].includes(id)
      : !isSourceRoute(id));

  return <AppShell route={behavior ? 'customers' : key === 'retail' ? 'sales' : (['twin-reconstructed', 'twin-semantic'].includes(route) || (route === 'twin-studio' && mode !== 'RETAIL_PILOT')) ? 'twin' : key} mode={mode} onNavigate={navigate}
    onSourceChange={changeSource} onSearch={() => { setSearch(''); searchDialog.current?.showModal(); }}>
    <a className="skip-link" href="#content" onClick={event => { event.preventDefault(); document.getElementById('content')?.focus(); }}>Đến nội dung chính</a>
    <main id="content" tabIndex={-1}>
      <div className="workspace-heading">
        <div><h1>{heading}</h1></div>
        {route !== 'twin-studio' && <div className="workspace-meta"><span className="time-label"><Clock3 size={15}/>{scopedWindow}</span>
          <Button aria-label="Bằng chứng nguồn" onClick={() => setEvidence(sourceEvidence)}><FileCheck2 size={16}/>Bằng chứng nguồn</Button></div>}
      </div>
      {view.invalid && <p className="workspace-notice" role="status">Tham số liên kết không hợp lệ. Đã dùng giá trị mặc định cho trường đó.</p>}
      {mode === 'RESEARCH' && researchPanels.includes(key) && <div className="sub-navigation" role="group" aria-label="Nguồn dữ liệu nghiên cứu">
        <button type="button" className={view.dataset === 'site03' ? 'active' : ''} aria-pressed={view.dataset === 'site03'} onClick={() => changeDataset('site03')}>Site03 · lịch sử</button>
        <button type="button" className={view.dataset === 'citic' ? 'active' : ''} aria-pressed={view.dataset === 'citic'} onClick={() => changeDataset('citic')}>CITIC · lịch sử</button>
        <button type="button" className={retailAction ? 'active' : ''} aria-pressed={retailAction} onClick={() => navigate('retailaction')}>RetailAction</button>
        <button type="button" onClick={() => navigate('intelligence')}>FreshRetailNet</button>
      </div>}
      {(key === 'customers' || key === 'behavior') &&
        <div className="sub-navigation" role="group" aria-label="Phân tích khách hàng">
          {normal && <button className={key === 'customers' ? 'active' : ''} aria-pressed={key === 'customers'} onClick={() => navigate('customers')}>Tổng quan khách hàng</button>}
          <button className={behavior ? 'active' : ''} aria-pressed={behavior} onClick={() => navigate('behavior')}>Phân tích hiện diện</button>
        </div>}
      {businessRoutes.includes(key) && <div className="sub-navigation" role="group" aria-label="Không gian nghiệp vụ">
        {businessRoutes.map(id => <button className={key === id ? 'active' : ''} aria-pressed={key === id} key={id} onClick={() => navigate(id)}>{titles[id]}</button>)}
      </div>}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div className="workspace-motion" key={mode + '/' + (view.dataset ?? '') + '/' + route + '/' + historyVersion}
          initial={{ opacity: reduced ? 1 : .8 }} animate={{ opacity: 1 }} exit={{ opacity: reduced ? 1 : .8 }}
          transition={{ duration: reduced ? 0 : .12 }}>
          <Suspense fallback={<Loading label="Đang mở không gian làm việc…"/>}>{content}</Suspense>
        </motion.div>
      </AnimatePresence>
      <footer className="app-footer"><span><ShieldCheck size={14}/>{route === 'twin-studio' ? 'Cấu hình cục bộ theo từng cửa hàng' : normal ? 'Dữ liệu mô phỏng' : mode === 'RESEARCH' ? 'Nguồn nghiên cứu offline' : 'Pilot chưa kết nối'}</span>
        <button onClick={() => setEvidence(sourceEvidence)}>Nguồn & giới hạn<ChevronRight size={14}/></button></footer>
    </main>
    <dialog ref={searchDialog} className="search-dialog" aria-label="Tìm màn hình">
      <div className="dialog-heading"><Search size={20}/><input aria-label="Tìm không gian làm việc" autoComplete="off"
        placeholder="Bạn cần xem điều gì?" value={search} onChange={event => setSearch(event.currentTarget.value)}/>
        <button aria-label="Đóng tìm kiếm" onClick={() => searchDialog.current?.close()}><X/></button></div>
      <div className="search-list">{searchable.filter(([, label]) => label.toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi')))
        .map(([id, label]) => <button key={id} onClick={() => { navigate(id); searchDialog.current?.close(); }}>{label}<ChevronRight size={15}/></button>)}</div>
    </dialog>
    <dialog ref={evidenceDialog} className="evidence-drawer" aria-label="Bằng chứng nguồn" onClose={() => setEvidence(null)}>
      <div className="dialog-heading"><h2>{evidence?.title}</h2><button aria-label="Đóng bằng chứng" onClick={() => evidenceDialog.current?.close()}><X/></button></div>
      {evidence && <div className="evidence-content">
        <Status tone={evidence.classification === 'synthetic' ? 'warning' : 'neutral'}>
          {evidence.classification === 'synthetic' ? 'Dữ liệu mô phỏng' : evidence.source || 'Bằng chứng SmartStore'}</Status>
        <p className="evidence-summary">{evidence.summary}</p>
        {evidence.facts && <dl className="evidence-facts">{evidence.facts.map(fact => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>}
        <details className="technical-evidence"><summary>Thông tin kỹ thuật</summary><pre>{JSON.stringify(evidence.raw ?? evidence, null, 2)}</pre></details>
        <Button onClick={() => {
          const link = document.createElement('a');
          const url = URL.createObjectURL(new Blob([JSON.stringify(evidence, null, 2)], { type: 'application/json' }));
          link.href = url;
          link.download = 'smartstore-evidence.json';
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }}><Download size={16}/>Lưu bằng chứng</Button>
      </div>}
    </dialog>
  </AppShell>;
}
