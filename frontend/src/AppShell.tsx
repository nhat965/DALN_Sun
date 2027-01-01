import { useEffect, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { Activity, Box, Boxes, Camera, ChartNoAxesCombined, ChevronDown, FlaskConical, Lightbulb, Package,
  Search, Settings2, ShieldCheck, ShoppingBag, SlidersHorizontal, Store, Users, X } from 'lucide-react';
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarInset,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarRail, SidebarTrigger, useSidebar } from './components/ui/sidebar';
import type { SourceMode } from './types-ui';
import './product-shell.css';

const overview = ['overview', 'Tổng quan', ChartNoAxesCombined] as const;
const twin = ['twin', 'Digital Twin', Box] as const;
const studio = ['twin-studio', 'SmartStore Studio', SlidersHorizontal] as const;
const camera = ['camera', 'Camera', Camera] as const;
const customers = ['customers', 'Khách hàng', Users] as const;
const settings = ['setup', 'Cấu hình cửa hàng', Settings2] as const;
const quality = ['quality', 'Chất lượng dữ liệu', ShieldCheck] as const;
const research = ['research', 'Nghiên cứu', FlaskConical] as const;
const interaction = ['retailaction', 'Hành vi tương tác', Activity] as const;
const intelligence = ['intelligence', 'Rủi ro hết hàng', Package] as const;
const inventoryTwin = ['inventory-twin', 'Tồn kho thông minh', Boxes] as const;

const groupsByMode = {
  SIMULATION: [
    { label: 'Cửa hàng', items: [overview, twin, camera, customers] },
    { label: 'Kinh doanh', items: [['sales', 'Bán hàng', ShoppingBag], ['inventory', 'Tồn kho & dự báo', Package],
      ['operations', 'Vận hành', Activity], ['whatif', 'Thử phương án', SlidersHorizontal], ['recommendations', 'Đề xuất', Lightbulb]] },
    { label: 'Thiết lập', items: [settings, quality] },
  ],
  RESEARCH: [
    { label: 'Nguồn nghiên cứu', items: [overview, inventoryTwin, intelligence, twin, camera, customers, research, interaction] },
    { label: 'Thiết lập', items: [quality, settings] },
  ],
  RETAIL_PILOT: [
    { label: 'Chuẩn bị kết nối', items: [overview, studio, settings, quality] },
  ],
} as const;

const locations = {
  SIMULATION: ['Cửa hàng mô phỏng', 'Tầng chính · dữ liệu mô phỏng'],
  RESEARCH: ['Không gian nghiên cứu', 'Nguồn độc lập theo địa điểm'],
  RETAIL_PILOT: ['Cửa hàng pilot', 'Chưa kết nối'],
} as const;

type Props = {
  route: string;
  mode: SourceMode;
  onNavigate: (route: string) => void;
  onSourceChange: (mode: SourceMode) => void;
  onSearch: () => void;
  children: ReactNode;
};

// The pinned Shadcn Admin sidebar owns keyboard and mobile Sheet interactions.
function AppSidebar({ route, mode, onNavigate }: Pick<Props, 'route' | 'mode' | 'onNavigate'>) {
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  useEffect(() => {
    if (!isMobile || !openMobile) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      setOpenMobile(false);
    };
    document.addEventListener('keydown', closeOnEscape, true);
    return () => document.removeEventListener('keydown', closeOnEscape, true);
  }, [isMobile, openMobile, setOpenMobile]);
  function open(id: string) {
    onNavigate(id);
    setOpenMobile(false);
  }

  return <Sidebar collapsible="icon" className="ss-sidebar">
    <SidebarHeader className="ss-sidebar-heading">
      <a className="ss-brand" href="#overview" aria-label="SmartStore Tổng quan" onClick={event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        open('overview');
      }}>
        <span><Store size={21} aria-hidden/></span><strong>SmartStore</strong>
      </a>
      {isMobile && <button type="button" className="ss-navigation-close" aria-label="Đóng điều hướng"
        onClick={() => setOpenMobile(false)}><X size={18} aria-hidden/></button>}
    </SidebarHeader>
    <SidebarContent role="navigation" aria-label="Điều hướng chính">
      {groupsByMode[mode].map(group => <SidebarGroup key={group.label}>
        <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
        <SidebarMenu>
          {group.items.map(([id, label, Icon]) => <SidebarMenuItem key={id}>
            <SidebarMenuButton className="ss-menu-button" isActive={route === id} tooltip={label}
              aria-label={label} aria-current={route === id ? 'page' : undefined} onClick={() => open(id)}>
              {route === id && <motion.span aria-hidden className="ss-active-nav" layoutId="active-sidebar"
                transition={{ type: 'spring', stiffness: 400, damping: 38 }}/>}
              <Icon aria-hidden/><span>{label}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>)}
        </SidebarMenu>
      </SidebarGroup>)}
    </SidebarContent>
    {mode === 'SIMULATION' && <SidebarFooter>
      <button className="ss-research-link" type="button" aria-label="Nghiên cứu" title="Nghiên cứu" onClick={() => open('research')}>
        <FlaskConical size={16} aria-hidden/><span>Nghiên cứu</span>
      </button>
    </SidebarFooter>}
    <SidebarRail/>
  </Sidebar>;
}

function ShellHeader({ mode, onSourceChange, onSearch }: Pick<Props, 'mode' | 'onSourceChange' | 'onSearch'>) {
  const { isMobile, open, openMobile } = useSidebar();
  const [name, scope] = locations[mode];
  return <header className="ss-header">
    <div className="ss-location">
      <SidebarTrigger aria-label="Thu gọn hoặc mở điều hướng" aria-expanded={isMobile ? openMobile : open}/>
      <span className="ss-header-rule"/>
      <Store size={17} aria-hidden/>
      <span>{name}<small>{scope}</small></span>
    </div>
    <div className="ss-header-actions">
      <label className="source-control">
        <span aria-hidden className={`source-indicator ${mode === 'SIMULATION' ? 'synthetic' : ''}`}/>
        <select aria-label="Nguồn dữ liệu" value={mode} onChange={event => onSourceChange(event.currentTarget.value as SourceMode)}>
          <option value="SIMULATION">Mô phỏng</option>
          <option value="RESEARCH">Nghiên cứu</option>
          <option value="RETAIL_PILOT">Pilot · chưa kết nối</option>
        </select>
        <ChevronDown size={13} aria-hidden/>
      </label>
      <button className="ss-search" type="button" aria-label="Tìm màn hình Ctrl K" aria-keyshortcuts="Control+k Meta+k" onClick={onSearch}>
        <Search size={17} aria-hidden/><span>Tìm màn hình</span>{' '}<kbd>Ctrl K</kbd>
      </button>
    </div>
  </header>;
}

export function AppShell({ children, route, mode, onNavigate, onSourceChange, onSearch }: Props) {
  return <SidebarProvider className="application shadcn-shell">
    <AppSidebar route={route} mode={mode} onNavigate={onNavigate}/>
    <SidebarInset>
      <ShellHeader mode={mode} onSourceChange={onSourceChange} onSearch={onSearch}/>
      {children}
    </SidebarInset>
  </SidebarProvider>;
}
