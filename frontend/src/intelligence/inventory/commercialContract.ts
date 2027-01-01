import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { queryString, resource, type Query } from './contract';

const day = z.iso.date();
const mass = z.number().int().nullable();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const week = z.number().int().min(1).max(52);
const region = z.enum(['CA-AB', 'CA-BC', 'CA-MB', 'CA-SK']);
const commodity = z.string().regex(/^[A-Z_]{1,32}$/);
export const commercialRequest = z.object({
  region, commodity, week: z.string().regex(/^(?:[1-9]|[1-4][0-9]|5[0-2])$/), combined: z.enum(['0','1']),
}).refine(v => v.week === '52' || v.combined === '0');
const root = z.object({ version: z.literal('inventory.api.1'), dataset: z.literal('cgc-primary'),
  revision: z.literal('cgc-2024-25-20260122-archive-v1'), model: z.literal('inventory.commercial.1'),
  index: digest, protocol: digest, precision: z.literal('WEEK'), citation: z.string().min(1),
  usageRestriction: z.literal('NONCOMMERCIAL_RESEARCH_ONLY'), release: z.literal('RESEARCH_ONLY'),
  evidence: z.literal('PUBLIC_RESEARCH_DATA'), licenceScope: z.string().min(1),
  source: z.url({ protocol: /^https$/, hostname: /^open\.canada\.ca$/ }),
  licenseUrl: z.literal('https://open.canada.ca/en/open-government-licence-canada'),
  termsUrl: z.literal('https://www.canada.ca/en/transparency/terms.html'),
  archive: z.url({ protocol: /^https$/, hostname: /^www\.grainscanada\.gc\.ca$/ }) });
const chosen = z.object({ region, week, combined: z.boolean(), knownAt: day, unit: z.literal('tonne'),
  vintage: z.literal('FINAL_ONLY'), mode: z.literal('POST_REVIEW') });
const notice = z.object({ file: z.string(), sha256: digest, cell: z.literal('Primary!A1') });
const period = z.object({ week, day, csvDay: day, start: day, stop: day, days: z.number().int().positive(),
  deferred: z.boolean(), issues: z.array(z.string()), deferral: notice.optional() });
const comparison = z.enum(['NO_OPENING', 'OPENING_UNVERIFIED', 'HOLD_FOR_REVIEW', 'INSUFFICIENT',
  'EXACT', 'WITHIN_ROUNDING', 'OUTSIDE_ROUNDING']);
const action = z.enum(['CHECK_INVENTORY_RECORD', 'INSPECT_DATA_CONFLICT']);
const point = z.object({ week, day, combined: z.boolean(), opening: mass, closing: mass, receipts: mass, dispatch: mass,
  delta: mass, net: mass, residual: mass, comparison, action: action.nullable(), snapshot: digest });
type Point = z.infer<typeof point>;
const pointFields = point.keyof().options;
// Verify the returned identities only. Never fill in a missing flow on the client.
function consistent(p: Point) {
  if (p.comparison === 'HOLD_FOR_REVIEW') {
    return p.action === 'INSPECT_DATA_CONFLICT' &&
      [p.closing, p.receipts, p.dispatch, p.delta, p.net, p.residual].every(x => x === null);
  }
  if (p.receipts !== null && p.dispatch !== null && p.net !== p.receipts - p.dispatch) return false;
  if (p.delta !== (p.closing === null || p.opening === null ? null : p.closing - p.opening)) return false;
  return p.residual === (p.delta === null || p.net === null ? null : p.delta - p.net);
}
export const flowCatalog = root.extend({ data: chosen.extend({
  regions: z.record(region, z.string()), period,
  items: z.array(point.extend({ commodity, name: z.string().min(1) })).length(15),
}) }).refine(({ data: d }) => d.period.week === d.week && new Set(d.items.map(i => i.commodity)).size === d.items.length &&
  d.items.every(p => p.week === d.week && p.combined === d.combined && p.day === d.period.day && consistent(p)));

const measurement = z.object({ quantity: mass, quantityUnit: z.literal('tonne'), valueStatus: z.enum(['OBSERVED','UNVERIFIED','MISSING']),
  kind: z.enum(['InventorySnapshot','StockReceipt','Dispatch']), businessDate: day, availableAt: day,
  observationId: z.string(), sourceRecordReference: z.string(), locationId: region, storeId: z.null(), productId: commodity,
  payload: z.object({ sku: z.null(), commodity }), checksum: digest,
  lineage: z.object({ fileSha256: digest }), corroboration: z.object({ file: z.string(), cell: z.string(), sha256: digest, quantity: mass }),
  period });
const workLink = z.object({ decisionReference: z.string(), snapshotReference: z.string(), locationId: region,
  commodity, sku: z.null() });
const mask = z.object({ unexplainedNetFlow: z.number().int(), knownNetFlow: z.number().int() });
export const flowDetail = root.extend({ data: chosen.extend({
  commodity, observations: z.array(measurement).min(3).max(4), history: z.array(point).min(1).max(52),
  state: z.object({ storeId: z.null(), locationId: region, sourceRevision: z.string(), businessDate: day,
    productId: commodity, datasetId: z.literal('cgc-primary'), entityScope: z.literal('REGIONAL_PRIMARY_ELEVATORS'),
    knownAt: day, period, openingPeriod: period.nullable(), combined: z.boolean(), deferral: notice.optional(),
    comparison, onHand: mass, knownSales: z.null(), knownReceipts: mass, knownDispatch: mass, roundingBound: z.number().int(),
    stepTonnes: z.number().int().positive(), quantityUnit: z.literal('tonne'), checksum: digest, snapshotId: z.string(),
    protocol: digest, calendarSha256: digest, evidenceReferences: z.array(z.string()).min(3).max(4),
    releaseState: z.literal('BLOCKED_PREFLIGHT'), evidenceStatus: z.literal('DIAGNOSTIC'),
    ledger: z.object({ unexplainedNetFlow: mass, previousOnHand: mass, knownNetFlow: mass, observedDelta: mass,
      status: z.enum(['NO_ADJACENT_BALANCE','PARTIAL','HOLD_FOR_REVIEW','NO_KNOWN_FLOW']),
      flows: z.object({ OtherInbound: z.null(), OtherOutbound: z.null(), StockAdjustment: z.null() }) }) }),
  decision: z.object({ decisionId: z.string(), snapshotChecksum: digest, storeId: z.null(), sku: z.null(),
    commodity, locationId: region, action, explanation: z.string(), recommendation: z.string(),
    state: z.enum(['DIAGNOSTIC','HOLD_FOR_REVIEW']), retrospective: z.literal(true) }).nullable(),
  alert: workLink.extend({ alertId: z.string(), lifecycle: z.literal('OPEN') }).nullable(),
  workItem: workLink.extend({ workItemId: z.string(), alertReference: z.string(), ownerGroup: z.null(), status: z.literal('OPEN') }).nullable(),
  scenario: z.object({ observedSnapshotChecksum: digest, inputChecksum: digest, outputChecksum: digest,
    status: z.literal('SIMULATION_ONLY'), realOrders: z.literal(false), deltaOnly: z.number().int(),
    withoutReceipt: mask, withoutDispatch: mask }).nullable(),
}) }).refine(({ data: d, protocol, revision }) => {
  const { state: s, decision, alert, workItem, history, observations, scenario } = d;
  const last = history.at(-1)!;
  const matches = (x: { locationId: string; commodity: string }) => x.locationId === d.region && x.commodity === d.commodity;
  return s.sourceRevision === revision && s.protocol === protocol && s.knownAt === d.knownAt &&
    s.productId === d.commodity && s.locationId === d.region && s.combined === d.combined && s.period.week === d.week &&
    s.businessDate === last.day && s.period.day === last.day && s.combined === !!s.deferral &&
    history.length === d.week && history.every((r, i) => consistent(r) && r.week === i+1 && r.combined === (d.combined && r.week === d.week) &&
      r.day <= last.day && (!i || r.day > history[i-1].day)) &&
    last.snapshot === s.checksum && last.closing === s.onHand && last.opening === s.ledger.previousOnHand &&
    last.receipts === s.knownReceipts && last.dispatch === s.knownDispatch && last.comparison === s.comparison &&
    last.residual === s.ledger.unexplainedNetFlow && last.net === s.ledger.knownNetFlow && last.delta === s.ledger.observedDelta &&
    new Set(observations.map(o => o.observationId)).size === observations.length &&
    observations.length === s.evidenceReferences.length && observations.every(o => o.productId === d.commodity &&
      o.locationId === d.region && o.payload.commodity === d.commodity && o.availableAt === d.knownAt &&
      o.period.week <= d.week && o.businessDate <= last.day && s.evidenceReferences.includes(o.observationId)) &&
    (last.residual === null ? !scenario : scenario?.observedSnapshotChecksum === s.checksum &&
      scenario.deltaOnly === last.delta && last.receipts !== null && last.dispatch !== null &&
      scenario.withoutReceipt.knownNetFlow === -last.dispatch &&
      scenario.withoutReceipt.unexplainedNetFlow === scenario.deltaOnly + last.dispatch &&
      scenario.withoutDispatch.knownNetFlow === last.receipts &&
      scenario.withoutDispatch.unexplainedNetFlow === scenario.deltaOnly - last.receipts) &&
    (last.action === null ? !decision && !alert && !workItem : decision?.action === last.action && matches(decision) &&
      decision.snapshotChecksum === s.checksum && alert?.decisionReference === decision.decisionId && matches(alert) &&
      alert.snapshotReference === s.snapshotId && workItem?.alertReference === alert.alertId && matches(workItem) &&
      workItem.decisionReference === decision.decisionId && workItem.snapshotReference === s.snapshotId);
});
export type FlowDetail = z.infer<typeof flowDetail>;
export type FlowCatalog = z.infer<typeof flowCatalog>;

function useFlow<T extends { data: z.infer<typeof chosen> }>(route: string, params: Query,
  schema: z.ZodType<T>, match: (data: T) => boolean, enabled = true) {
  const url = resource + 'commercial-' + route + '.json?' + queryString({ dataset: 'cgc-primary', review: '1', ...params });
  return useQuery({ queryKey: ['inventory-v1', url], enabled, retry: false, gcTime: 30000, staleTime: 0,
    queryFn: async ({ signal }) => {
      const res = await fetch(url, { signal });
      if (res.status === 503) throw Error('Chưa có chỉ mục. Chạy npm run retail:inventory:flows -- prepare rồi npm run retail:inventory:flows -- build.');
      if (!res.ok) throw Error('Không thể đối chiếu. Chọn lại tỉnh, nhóm hàng và tuần công bố.');
      const body = schema.safeParse(await res.json());
      if (!body.success || body.data.data.region !== params.region || body.data.data.week !== Number(params.week) ||
          body.data.data.combined !== (params.combined === '1') || !match(body.data)) {
        throw Error('Số liệu trả về không khớp kỳ, nhóm hàng hoặc phiên bản nguồn đã chọn.');
      }
      return body.data;
    } });
}

export function useCommercial({ commodity, ...scope }: z.infer<typeof commercialRequest>) {
  const list = useFlow('catalog', scope, flowCatalog, () => true);
  const index = list.data?.index, revision = list.data?.revision;
  const item = list.data?.data.items.find(r => r.commodity === commodity);
  const detail = useFlow('replay', { ...scope, index, revision, commodity, snapshot: item?.snapshot }, flowDetail,
    result => result.index === index && result.revision === revision && result.protocol === list.data?.protocol &&
      result.data.commodity === commodity && result.data.state.checksum === item?.snapshot &&
      result.data.knownAt === list.data?.data.knownAt, !!item && !list.isError);
  // Compare even on a cache hit when only the catalogue has just been revalidated.
  const last = detail.data?.data.history.at(-1);
  const mismatch = !!item && !!last && (detail.data?.protocol !== list.data?.protocol ||
    detail.data?.data.knownAt !== list.data?.data.knownAt || pointFields.some(key => last[key] !== item[key]));
  return { list, item, detail, mismatch };
}
