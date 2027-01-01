import type { ResearchDataset } from './citic';
import type { Selection, SourceMode } from './types-ui';

export type Layout = 'fixture' | 'saved';
export type Camera = 'HallSeg' | 'HallWide';
export type AnalyticsContext = {
  start: number;
  end: number;
  layout: Layout;
  zone: string;
  sku: string;
  revision?: number;
};
export type ResearchContext = { camera: Camera; frame: number; start: number; end: number; zone: string };
export type DecisionKind = 'checkout' | 'inventory' | 'staffing' | 'layout';
export const decisionRoute = (type: DecisionKind) => 'what-if-' + type;
export type DecisionOptions = Record<string, string>;
export type WorkspaceContext = {
  route: string;
  mode: SourceMode;
  dataset?: ResearchDataset;
  analytics: AnalyticsContext;
  research: ResearchContext;
  selected: Selection;
  decisions: Partial<Record<DecisionKind, DecisionOptions>>;
  bin: 'all' | 'first' | 'last';
  invalid?: boolean;
};

export const initialAnalytics: AnalyticsContext = { start: 0, end: 240, layout: 'fixture', zone: '', sku: '' };
export const initialResearch: ResearchContext = { camera: 'HallSeg', frame: 0, start: 0, end: 750, zone: '' };

const routeSet = new Set(['overview', 'twin', 'twin-config', 'twin-studio', 'twin-reconstructed', 'twin-semantic', 'camera', 'customers', 'behavior', 'sales', 'retail',
  'inventory', 'operations', 'recommendations', 'whatif', 'what-if-checkout', 'what-if-inventory', 'what-if-layout',
  'what-if-staffing', 'what-if-replay-checkout', 'what-if-replay-inventory', 'what-if-replay-layout',
  'setup', 'quality', 'research', 'retailaction', 'intelligence', 'inventory-twin']);
const researchRoutes = new Set(['twin', 'camera', 'customers', 'behavior']);
const decisionKeys = {
  checkout: ['counters', 'serviceSeconds'],
  inventory: ['etaDays', 'dailyDemand', 'orderQuantity', 'sku'],
  staffing: ['bin'],
  layout: ['placement'],
} as const;
const decisionKinds = Object.keys(decisionKeys) as DecisionKind[];
const scopedId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;
const decimal = /^\d{1,15}$/u;

export function researchDatasetFor(route: string, dataset?: ResearchDataset): ResearchDataset | undefined {
  if (route === 'twin-reconstructed' || route === 'twin-semantic') return 'site03';
  if (route === 'retailaction' || route === 'intelligence' || route === 'inventory-twin') return undefined;
  return dataset ?? (researchRoutes.has(route) ? 'citic' : undefined);
}

export function readWorkspace(url: URL): WorkspaceContext {
  const route = url.hash.slice(1) || 'overview';
  const { searchParams } = url;
  let invalid = false;
  const value = (key: string) => {
    const values = searchParams.getAll(key);
    if (values.length > 1) invalid = true;
    return values.length === 1 ? values[0] : undefined;
  };
  const integer = (key: string, fallback: number, limit: number) => {
    const raw = value(key);
    if (raw === undefined) return fallback;
    if (decimal.test(raw) && Number(raw) <= limit) return Number(raw);
    invalid = true;
    return fallback;
  };
  const id = (key: string) => {
    const raw = value(key);
    if (raw === undefined) return '';
    if (scopedId.test(raw)) return raw;
    invalid = true;
    return '';
  };
  const rawMode = value('source');
  const rawDataset = value('dataset');
  const requestedMode = rawMode === 'RESEARCH' || rawMode === 'RETAIL_PILOT' || rawMode === 'SIMULATION' ? rawMode : undefined;
  if (rawMode !== undefined && requestedMode === undefined) invalid = true;
  const mode: SourceMode = ['research', 'retailaction', 'intelligence', 'inventory-twin', 'twin-reconstructed', 'twin-semantic'].includes(route) ? 'RESEARCH'
    : requestedMode ?? (rawDataset === 'citic' ? 'RESEARCH' : 'SIMULATION');
  const requestedDataset = rawDataset === 'citic' || rawDataset === 'site03' ? rawDataset : undefined;
  if (mode === 'RESEARCH' && rawDataset !== undefined && requestedDataset === undefined) invalid = true;
  const dataset = mode === 'RESEARCH' ? researchDatasetFor(route, requestedDataset) : undefined;
  const brokenRoute = !routeSet.has(route);
  const view: WorkspaceContext = { route, mode, dataset, analytics: { ...initialAnalytics }, research: { ...initialResearch },
    selected: null, decisions: {}, bin: 'all' };
  if (mode === 'SIMULATION') {
    const rawLayout = value('layout');
    if (rawLayout !== undefined && rawLayout !== 'fixture' && rawLayout !== 'saved') invalid = true;
    const layout = rawLayout === 'saved' ? 'saved' : 'fixture';
    const start = integer('start', 0, 239);
    const end = integer('end', 240, 240);
    const zone = id('zone');
    const sku = id('sku');
    const revision = layout === 'saved' ? integer('revision', -1, Number.MAX_SAFE_INTEGER) : -1;
    if (start >= end) invalid = true;
    view.analytics = { ...initialAnalytics, ...(start < end && { start, end }), layout, zone, sku,
      ...(revision >= 0 && { revision }) };
    const focus = value('focus');
    const camera = id('simCamera');
    const fixture = id('furnishing');
    if (focus === 'camera' && camera) view.selected = { kind: 'camera', id: camera, source: 'synthetic' };
    else if (focus === 'fixture' && fixture) view.selected = { kind: 'fixture', id: fixture, source: 'synthetic' };
    else if (focus === 'zone' && zone) view.selected = { kind: 'zone', id: zone, source: 'synthetic' };
    else if (sku) view.selected = { kind: 'sku', id: sku, source: 'synthetic' };
    else if (zone) view.selected = { kind: 'zone', id: zone, source: 'synthetic' };
    const bin = value('salesBin');
    if (bin === 'first' || bin === 'last') view.bin = bin;

    for (const kind of decisionKinds) {
      const params: DecisionOptions = {};
      for (const field of ['layout', 'objective', 'revision', ...decisionKeys[kind]]) {
        const raw = value(kind + '.' + field);
        if (raw === undefined) continue;
        if (scopedId.test(raw)) params[field] = raw;
        else invalid = true;
      }
      if (Object.keys(params).length) view.decisions[kind] = params;
    }
  } else if (mode === 'RESEARCH' && dataset === 'citic') {
    const rawCamera = value('camera');
    if (rawCamera !== undefined && rawCamera !== 'HallSeg' && rawCamera !== 'HallWide') invalid = true;
    const camera = rawCamera === 'HallWide' ? 'HallWide' : 'HallSeg';
    const start = integer('start', 0, 749);
    const end = integer('end', 750, 750);
    if (start >= end) invalid = true;
    view.research = { ...initialResearch, ...(start < end && { start, end }), camera, frame: integer('frame', 0, 749),
      zone: id('zone') };
    view.selected = rawCamera === 'HallSeg' || rawCamera === 'HallWide' ? { kind: 'camera', id: camera, source: 'real' } : null;
  }
  return { ...view, invalid: invalid && !brokenRoute };
}

export function knownRoute(route: string) { return routeSet.has(route); }

export function makeWorkspaceUrl(base: URL, view: WorkspaceContext): URL {
  const url = new URL(base);
  url.search = '';
  url.hash = view.route;
  const query = url.searchParams;
  if (view.mode !== 'SIMULATION') query.set('source', view.mode);
  if (view.mode === 'SIMULATION') {
    const { start, end, layout, zone, sku, revision } = view.analytics;
    if (start !== 0 || end !== 240) {
      query.set('start', String(start));
      query.set('end', String(end));
    }
    if (layout === 'saved') {
      query.set('layout', layout);
      if (revision !== undefined) query.set('revision', String(revision));
    }
    if (zone) query.set('zone', zone);
    if (sku) query.set('sku', sku);
    if (view.selected?.kind === 'zone' && sku) query.set('focus', 'zone');
    if (view.selected?.source === 'synthetic' && view.selected.kind === 'camera') {
      query.set('focus', 'camera');
      query.set('simCamera', view.selected.id);
    }
    if (view.selected?.source === 'synthetic' && view.selected.kind === 'fixture') {
      query.set('focus', 'fixture');
      query.set('furnishing', view.selected.id);
    }
    if (view.bin !== 'all') query.set('salesBin', view.bin);
    for (const kind of decisionKinds) {
      const options = view.decisions[kind];
      if (!options) continue;
      for (const field of ['layout', 'objective', 'revision', ...decisionKeys[kind]]) {
        if (options[field]) query.set(kind + '.' + field, options[field]);
      }
    }
  } else if (view.mode === 'RESEARCH' && view.dataset) {
    query.set('dataset', view.dataset);
    if (view.dataset === 'citic') {
      const { camera, frame, start, end, zone } = view.research;
      query.set('camera', camera);
      if (frame) query.set('frame', String(frame));
      if (start !== 0 || end !== 750) {
        query.set('start', String(start));
        query.set('end', String(end));
      }
      if (zone) query.set('zone', zone);
    }
  }
  return url;
}
