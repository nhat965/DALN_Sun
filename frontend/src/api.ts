import { citicSchema, citicVideoSchema } from './citic.ts';
import type { ZodType } from 'zod';
import {
  checkoutSchema, commandSchema, contextSchema, geometrySchema, pilotSchema, researchSchema,
  scenarioDetailSchemas, scenarioSchemas, site03Schema, spatialSchema,
} from './types.ts';
import type {
  CheckoutDetail, CheckoutInput, CheckoutScenario, InventoryScenario, LayoutDetail, LayoutScenario,
  Scenario, ScenarioDetailInput, ScenarioInput,
  StoreCommand, StoreContext, StoreFilters, StoreScope,
} from './types.ts';

export class StoreApiError extends Error {
  readonly route: string;
  readonly status: number;

  constructor(route: string, status: number, message: string) {
    super(message);
    this.name = 'StoreApiError';
    this.route = route;
    this.status = status;
  }
}

async function get<T>(route: string, schema: ZodType<T>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(route, { signal, headers: { Accept: 'application/json' } });
  const json = response.headers.get('Content-Type')?.startsWith('application/json');
  const body: unknown = json ? await response.json() : null;
  if (!response.ok) {
    const message = body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
      ? body.message : 'Không tải được dữ liệu.';
    throw new StoreApiError(route, response.status, message);
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    const field = result.error.issues[0]?.path.join('.') || 'JSON';
    throw new StoreApiError(route, response.status, 'Phản hồi không đúng định dạng (' + field + ').');
  }
  return result.data;
}

function routeWithParams(route: string, params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value));
  }
  return search.size ? route + '?' + search : route;
}

function scenario(input: Extract<ScenarioInput, { kind: 'checkout' }>, signal?: AbortSignal): Promise<CheckoutScenario>;
function scenario(input: Extract<ScenarioInput, { kind: 'layout' }>, signal?: AbortSignal): Promise<LayoutScenario>;
function scenario(input: Extract<ScenarioInput, { kind: 'inventory' }>, signal?: AbortSignal): Promise<InventoryScenario>;
function scenario(input: ScenarioInput, signal?: AbortSignal): Promise<Scenario>;
function scenario(input: ScenarioInput, signal?: AbortSignal): Promise<Scenario> {
  return get<Scenario>(routeWithParams('/store/scenario.json', input), scenarioSchemas[input.kind], signal);
}

function scenarioDetail(input: Extract<ScenarioDetailInput, { kind: 'checkout' }>, signal?: AbortSignal): Promise<CheckoutDetail>;
function scenarioDetail(input: Extract<ScenarioDetailInput, { kind: 'layout' }>, signal?: AbortSignal): Promise<LayoutDetail>;
function scenarioDetail(input: ScenarioDetailInput, signal?: AbortSignal): Promise<CheckoutDetail | LayoutDetail>;
function scenarioDetail(input: ScenarioDetailInput, signal?: AbortSignal): Promise<CheckoutDetail | LayoutDetail> {
  return get<CheckoutDetail | LayoutDetail>(routeWithParams('/app/api/scenario-detail.json', input),
    scenarioDetailSchemas[input.kind], signal);
}

export const api = {
  context: (signal?: AbortSignal) => get('/store/context.json', contextSchema, signal),
  command: (signal?: AbortSignal) => get('/store/command.json', commandSchema, signal),
  geometry: (signal?: AbortSignal) => get('/store/display-geometry.json', geometrySchema, signal),
  spatial: (signal?: AbortSignal) => get('/store/spatial-view.json', spatialSchema, signal),
  research: (signal?: AbortSignal) => get('/product/research.json', researchSchema, signal),
  pilot: (signal?: AbortSignal) => get('/product/pilot.json', pilotSchema, signal),
  citic: (signal?: AbortSignal) => get('/twin/citic.json', citicSchema, signal),
  citicVideo: (signal?: AbortSignal) => get('/twin/citic-video.json', citicVideoSchema, signal),
  site03: (signal?: AbortSignal) => get('/twin/site03.json', site03Schema, signal),
  checkout: (input: CheckoutInput = {}, signal?: AbortSignal) =>
    get(routeWithParams('/store/checkout.json', input), checkoutSchema, signal),
  scenario,
  scenarioDetail,
};

export function sameStoreScope(first: StoreScope, ...others: StoreScope[]) {
  return others.every(other =>
    first.mode === other.mode && first.classification === other.classification &&
    first.storeId === other.storeId && first.floorId === other.floorId &&
    first.layoutVersion === other.layoutVersion && first.clockId === other.clockId &&
    first.startSeconds === other.startSeconds && first.endSeconds === other.endSeconds);
}

export function applyStoreFilters(context: StoreContext, command: StoreCommand, filters: StoreFilters = {}) {
  if (!sameStoreScope(context.scope, command.scope)) {
    throw new Error('Dữ liệu thuộc cửa hàng, mặt bằng hoặc cửa sổ khác nhau.');
  }
  const { cameraId, zoneId, sku } = filters;
  const { startSeconds = context.scope.startSeconds, endSeconds = context.scope.endSeconds } = filters;
  const productZone = sku ? command.products.find(product => product.sku === sku)?.zoneId : undefined;
  const matchesZone = (candidate: string | null) =>
    (!zoneId || candidate === zoneId) && (!sku || (productZone !== undefined && candidate === productZone));
  const cameraZones = context.cameraZones.filter(row =>
    (!cameraId || row.cameraId === cameraId) && matchesZone(row.zoneId));
  const visibleZones = new Set(cameraZones.filter(row => row.coverageRatio > 0).map(row => row.zoneId));
  const matchesCoveredZone = (candidate: string) => matchesZone(candidate) && (!cameraId || visibleZones.has(candidate));

  return {
    // Zone and product rows retain whole-window totals. Time only limits observations and complete bins.
    zones: command.zones.filter(row => matchesCoveredZone(row.zoneId)),
    products: command.products.filter(row => matchesCoveredZone(row.zoneId) && (!sku || row.sku === sku)),
    bins: command.trends.bins.filter(bin => startSeconds <= bin.startSeconds && bin.endSeconds <= endSeconds),
    cameraSamples: context.cameraTrace.samples.filter(row => (!cameraId || row.cameraId === cameraId) &&
      matchesZone(row.zoneId) && startSeconds <= row.seconds && row.seconds < endSeconds),
    cameraZones,
    cameras: context.geometry.cameras.filter(camera => (!cameraId || camera.id === cameraId) &&
      ((!zoneId && !sku) || cameraZones.some(row => row.cameraId === camera.id && row.coverageRatio > 0))),
    alerts: command.alerts.filter(alert =>
      (!(zoneId || cameraId || sku) || (alert.zoneId !== undefined && matchesCoveredZone(alert.zoneId))) &&
      (!sku || alert.sku === sku)),
  };
}
