export type Point = [number, number];
export type Bounds = [number, number, number, number];
export const zoneLabels = {
  entrance: 'Lối vào', exit: 'Lối ra', aisle: 'Lối đi', product: 'Bán hàng', checkout: 'Thanh toán',
  queue: 'Xếp hàng', storage: 'Kho',
};
export type Zone = { id: string; name: string; kind: keyof typeof zoneLabels; bounds: Bounds };
type Placement = { id: string; name: string; zoneId: string; bounds: Bounds };
export type Camera = {
  id: string; name: string; position: Point; orientationDegrees: number | null; sourceRef: string | null;
  calibrationRef: string | null; coverage: { kind: 'SIMULATED' | 'MANUAL'; bounds: Bounds } | null;
};
export type StoreConfiguration = {
  schemaVersion: 1; mode: 'SIMULATION'; classification: 'synthetic'; provenance: string;
  store: { id: string; name: string };
  floor: { id: string; layoutVersion: string; coordinateRef: string; unit: 'metre'; origin: 'bottom-left'; axes: ['right', 'up']; bounds: Bounds };
  zones: Zone[];
  shelves: (Placement & { sku: string | null })[];
  checkouts: (Placement & { queueZoneId: string | null })[];
  cameras: Camera[];
  business: { posRef: string | null; inventoryRef: string | null; checkoutZoneId: string | null };
};
export type Snapshot = { revision: number; configuration: StoreConfiguration };
export type Validation = { valid: boolean; issues: { field: string; code: string }[] };
export const configurationKey = ['store-configuration'] as const;

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = response.headers.get('content-type')?.startsWith('application/json') ? await response.json() : null;
  if (!response.ok || data === null) throw new Error(data?.message ?? 'Không thể kết nối kho cấu hình.');
  return data;
}

const jsonRequest = (method: 'POST' | 'PUT', value: unknown) => ({
  method, body: JSON.stringify(value), headers: { 'Content-Type': 'application/json' },
});
const configUrl = '/store/configuration.json';
export const configurationApi = {
  read: (signal?: AbortSignal) => request<Snapshot>(configUrl, { signal }),
  validate: (configuration: StoreConfiguration) => request<Validation>('/store/configuration/validate', jsonRequest('POST', configuration)),
  save: (snapshot: Snapshot) => request<Snapshot>(configUrl, jsonRequest('PUT', snapshot)),
};

export const coverageLabel = (camera: Camera) => camera.coverage?.kind === 'SIMULATED'
  ? 'Vùng phủ mô phỏng' : camera.coverage?.kind === 'MANUAL' ? 'Vùng phủ khai báo' : 'Chưa biết vùng phủ';
