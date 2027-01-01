import type { ShelfMarkers } from '../../../scene/spatialModel';
import type { Layout, Location, Snapshot } from './contracts';

export const stateName: Record<string,string> = {
  AVAILABLE_OBSERVED:'Thấy sản phẩm', EMPTY_OBSERVED:'Quan sát thấy trống', LOW_AVAILABILITY_CANDIDATE:'Có dấu hiệu ít hàng',
  EMPTY_CANDIDATE:'Có thể trống', PARTIALLY_OCCLUDED:'Che một phần', FULLY_OCCLUDED:'Bị che hoàn toàn',
  NOT_VISIBLE:'Không nhìn thấy', STALE_OBSERVATION:'Quan sát đã cũ', UNKNOWN:'Chưa xác định',
};
export const missing: Record<string,string> = {
  ACTIVE_PLACEMENT:'vị trí còn hiệu lực', CURRENT_STORE_BALANCE:'số dư hiện hành',
  CLEAR_SHELF_OBSERVATION:'góc nhìn rõ tại kệ', INDEPENDENT_FIELD_EVIDENCE:'kiểm chứng độc lập tại cửa hàng',
};
export const eventName: Record<string,string> = {
  GEOMETRY:'Mở bản đồ', PLACEMENT:'Thay đổi vị trí', CAMERA_OFFLINE:'Mất camera', OBSERVATION:'Quan sát',
  ALERT:'Cảnh báo', CONFLICT:'Mâu thuẫn',
};
export const priority:Record<string,string> = {HIGH:'Ưu tiên cao',REVIEW:'Cần đối chiếu',NORMAL:'Theo lịch'};
export const layerName = {
  availability:'Quan sát tại kệ', placement:'Vị trí SKU', stock:'Tồn cấp cửa hàng', alert:'Cảnh báo mới',
  work:'Việc còn mở', fresh:'Độ mới của quan sát', camera:'Góc nhìn mặt kệ', none:'Chỉ mặt bằng',
};
export type Layer = keyof typeof layerName;
const ink = { danger:'#b4253a', caution:'#954b06', known:'#205b9b', muted:'#536275', review:'#714498' };
const marker = (symbol: string, label: string, color: string) => ({ symbol, label, color });
const unknown = marker('?','Chưa rõ',ink.muted);
const conflict = marker('!','Mâu thuẫn',ink.danger);
const blocked = marker('×','Bị che hoặc ngoài tầm nhìn',ink.muted);
const empty = marker('0','Kệ báo trống',ink.caution);
const present = marker('✓','Thấy sản phẩm',ink.known);
const candidate = marker('~','Cần kiểm tra',ink.review);
const stale = marker('◷','Quan sát cũ',ink.muted);
function signal(locations: Location[]) {
  if (locations.some(l=>l.conflict)) return conflict;
  const states=locations.map(l=>l.view?.status);
  if (states.includes('EMPTY_OBSERVED')) return empty;
  if (states.some(s=>s?.endsWith('CANDIDATE'))) return candidate;
  if (states.some(s=>['NOT_VISIBLE','PARTIALLY_OCCLUDED','FULLY_OCCLUDED'].includes(s??''))) return blocked;
  if (states.includes('STALE_OBSERVATION')) return stale;
  if (!states.length || states.some(s=>!s || s==='UNKNOWN')) return unknown;
  return present;
}

export function mapMarkers(d: Snapshot | undefined, layout: Layout, layer: Layer, cameraId: string) {
  const markers: ShelfMarkers = {};
  if (!d || layer==='none') return markers;
  for (const {shelfId:key} of layout.shelves) {
    const items = d.products.flatMap(p=>p.locations.flatMap(l=>l.placement?.shelfId===key ? [{p,l}] : []));
    const locations = items.map(({l})=>l);
    const amount = new Set(items.map(({p})=>p.sku)).size;
    if (layer==='availability') markers[key]=signal(locations);
    if (layer==='placement') markers[key]=amount ? marker(String(amount), 'SKU được gắn', ink.known) : unknown;
    if (layer==='stock') {
      const balances=items.map(({p})=>p.inventory.onHand);
      markers[key]=balances.includes(0)?marker('0','Có SKU hết ở cấp cửa hàng',ink.caution)
        : !amount || balances.includes(null)?unknown:marker('+','Tất cả SKU có số dư dương',ink.known);
    }
    if (layer==='fresh') markers[key]=locations.some(l=>l.view?.coverage==='STALE')?stale:
      !amount || locations.some(l=>l.view?.coverage!=='OBSERVED')?unknown:marker('✓','Có quan sát trong ngày',ink.known);
    if (layer==='work') {
      const jobs=d.queue.filter(q=>q.workItem.shelfId===key);
      if(jobs.length) markers[key]=marker(String(jobs.length),'Việc còn mở',ink.review);
    }
    if (layer==='alert' && locations.some(l=>l.alert)) markers[key]=locations.some(l=>l.conflict)?conflict:candidate;
    if (layer==='camera') {
      const face=layout.cameras.find(c=>c.cameraId===cameraId)?.targets.find(t=>t.shelfId===key)?.face;
      markers[key]=!face || d.disconnected.includes(cameraId)?unknown:face.projection==='VISIBLE_CANDIDATE'
        ?marker('◎','Có thể thấy tâm mặt kệ',ink.known):blocked;
    }
  }
  return markers;
}
