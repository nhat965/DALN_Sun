import { z } from 'zod';

const n = z.number().finite();
const s = z.string();
const id = s.min(1);
const textList = z.array(s);
const xy = z.tuple([n, n]);
const xyz = z.tuple([n, n, n]);
const bounds = z.tuple([n, n, n, n]);
const metre = z.literal('metre');
const simulation = z.literal('SIMULATION');
const simulated = z.literal('SIMULATED_DATA');
const version = z.literal(1);
const window = z.object({ startSeconds: n, endSeconds: n });
const scope = window.extend({
  mode: simulation, classification: simulated, storeId: id, floorId: id, layoutVersion: id, clockId: id,
}).refine(value => value.startSeconds < value.endSeconds);
const scoped = z.object({ schemaVersion: version, scope });
const placement = z.enum(['front', 'rear']);
const area = z.object({ id, label: s, kind: s, vertices: z.array(xy).min(3) });
const coverage = z.object({ cameraId: id, zoneId: id, coveredAreaSquareMetres: n, coverageRatio: n });
const matrix = z.array(z.array(n));
const trace = z.object({ cameraId: id, calibrationRef: id, floorId: id, layoutVersion: id, seconds: n,
  imageXY: xy, floorXY: xy, zoneId: id.nullable(), mode: simulation,
  provenance: z.literal('SYNTHETIC_PROJECTED_JOURNEY_POINT') });
const camera = z.object({ id, label: s, calibrationRef: id, position: xyz,
  image: z.object({ width: n, height: n }), intrinsics: matrix, extrinsics: matrix, projection: matrix,
  floorHomography: matrix, inverseFloorHomography: matrix, footprint: z.array(xy),
  footprintBounds: bounds, footprintAreaSquareMetres: n,
  zoneCoverage: z.array(z.object({ zoneId: id, areaSquareMetres: n, fraction: n })) });
const product = z.object({ sku: id, name: s, zoneId: id, unitsSold: n, revenueMinor: n, endingStock: n });
const recommendation = z.object({ id, title: s, evidence: s, action: s, tradeOff: s,
  verification: s, humanReview: z.literal(true) });
const intake = z.object({ schemaVersion: version, status: z.literal('BLOCKED'), gaps: textList,
  evaluated: s, physicalSynchronization: z.literal('UNVERIFIED'),
  physicalAccuracy: z.literal('NOT_EVALUATED'), materialized: z.literal(false) });
const sales = z.object({ arrivals: n, checkoutArrivals: n, transactions: n, revenueMinor: n });
export const contextSchema = scoped.extend({
  layout: z.object({ bounds, coordinateUnit: metre, zones: z.array(area),
    nodes: z.array(z.object({ id, label: s, x: n, y: n })),
    edges: z.array(z.object({ from: id, to: id, distanceMetres: n })),
    promotion: z.object({ placement, nodeId: id, zoneId: id }) }),
  geometry: z.object({ schemaVersion: version, classification: simulated,
    scope: z.object({ id, siteId: id, floorId: id, layoutVersion: id, coordinateFrame: id, unit: metre,
      axes: z.object({ x: s, y: s, z: s }) }),
    floor: z.object({ bounds, planeZ: n }), timeline: z.object({ unit: s, source: s }),
    cameras: z.array(camera), overlap: z.object({ status: s, polygon: z.array(xy), areaSquareMetres: n }),
    validation: z.object({ status: s, method: s, maxProjectionResidualPixels: n, maxFloorResidualMetres: n }),
    realSite03: z.object({ status: z.literal('NOT_EVALUATED'), physicalSynchronization: z.literal('UNVERIFIED'), reason: s }) }),
  cameraZones: z.array(coverage),
  cameraTrace: z.object({ status: s, sampleCountsByCamera: z.record(s, n), samples: z.array(trace), limitations: s }),
  placements: z.array(z.object({ sku: id, zoneId: id, fromSeconds: n, toSeconds: n })),
  metrics: sales.extend({ currency: s, skuRows: z.array(product.extend({ zoneVisitors: n, zoneDwellSeconds: n })) }),
  quality: z.object({ physicalPilot: z.literal('NOT_CONNECTED'), physicalSync: z.literal('UNVERIFIED'),
    spatialCoverage: s, realBusinessClaims: z.literal('NOT_EVALUATED') }),
  recommendations: z.array(recommendation), sources: z.array(z.object({ label: s, description: s })),
  limitedBy: textList, pilotRequirements: z.array(z.object({ id, label: s, requires: textList })), pilotIntake: intake,
});
export const commandSchema = scoped.extend({
  currency: s, kpis: sales.extend({ unitsSold: n }),
  trends: z.object({ binSeconds: n, bins: z.array(window.merge(sales)) }),
  zones: z.array(z.object({ zoneId: id, label: s, kind: s, visitors: n, visits: n, stationaryDwellSeconds: n })),
  products: z.array(product),
  alerts: z.array(z.object({ id, kind: s, title: s, summary: s, evidenceHref: s,
    sku: id.optional(), zoneId: id.optional(), endingStock: n.optional() })),
  definitions: z.record(s, s),
});
export const geometrySchema = scoped.extend({
  classification: simulated, unit: metre, provenance: z.literal('R14_SYNTHETIC_FURNISHINGS_DISPLAY_ONLY'),
  walls: z.array(z.object({ id, from: xy, to: xy, heightMetres: n })),
  furnishings: z.array(z.object({ id, zoneId: id, label: s, kind: s, bounds, heightMetres: n })),
});
export const spatialSchema = scoped.extend({
  unit: metre, source: z.literal('SIMULATED_ROUTE_WAYPOINTS'), paths: z.array(z.array(xyz)),
});

const decision = z.object({ problem: s, action: s, alternatives: textList, tradeOff: s, risk: z.union([s, z.record(s, n)]),
  validation: s, evidence: textList, assumptions: z.union([textList, z.record(s, z.unknown())]),
  limitations: textList, humanReview: z.literal(true) });
const queueMetrics = z.object({ arrivalCount: n, startedCount: n, completedCount: n, waitingAtHorizon: n, inServiceAtHorizon: n,
  meanWaitSeconds: n.nullable(), medianWaitSeconds: n.nullable(), p95WaitSeconds: n.nullable(),
  maxQueueLength: n, busySeconds: n, counterSeconds: n, utilization: n });
const queueRun = z.object({ counters: n, metrics: queueMetrics });
const arrivalBin = window.extend({ arrivals: n });
export const checkoutSchema = scoped.extend({
  source: z.object({ zoneId: id, kind: s, coverage: s, generator: s, seed: n, placement }),
  arrivals: z.object({ total: n, binSeconds: n, bins: z.array(arrivalBin), peakWindows: z.array(arrivalBin) }),
  assumptions: z.object({ serviceSeconds: n, initialQueue: n, discipline: s, waitingStatistics: s }),
  baseline: queueRun, alternative: queueRun,
});
const checkoutScenario = checkoutSchema.extend({ kind: z.literal('checkout'), decision });
const layoutRun = z.object({ placement, zoneId: id, metrics: z.object({ arrivals: n, visits: n, visitors: n,
  stationaryDwellSeconds: n, promotionExposures: n, promotionDwellSeconds: n, distanceMetres: n, checkoutArrivals: n }) });
const layoutScenario = scoped.extend({ kind: z.literal('layout'), baseline: layoutRun, alternative: layoutRun, decision,
  assumptions: textList, limitations: textList,
  evidence: z.object({ seed: n, source: s, commerceStatus: s, currency: s,
    commerceByZone: z.array(z.object({ zoneId: id, products: z.array(product.omit({ zoneId: true })) })) }),
});
const inventoryRun = z.object({ etaDate: s, delayDays: n,
  metrics: z.object({ demandUnits: n, fulfilledUnits: n, lostDemandUnits: n, fillRate: n.nullable(), stockoutDays: n,
    endingStock: n, endingPendingUnits: n, receivedUnits: n, ordersPlaced: n, orderedUnits: n, averageInventory: n }),
  days: z.array(z.object({ date: s, day: n, openingStock: n, receivedUnits: n, demandUnits: n, fulfilledUnits: n,
    lostDemandUnits: n, closingStock: n, inventoryPositionBeforeOrder: n, pendingUnits: n, orderedUnits: n,
    orderDueDay: n.nullable() })),
  pendingShipments: z.array(z.object({ dueDay: n, units: n, dueDate: s })),
});
const inventoryScope = scoped.extend({ kind: z.literal('inventory'), sku: id, zoneId: id });
const inventoryScenario = z.discriminatedUnion('status', [
  inventoryScope.extend({ status: z.literal('UNAVAILABLE'), reason: s }),
  inventoryScope.extend({ status: z.literal('AVAILABLE'), baseline: inventoryRun, alternative: inventoryRun, decision,
    forecast: z.object({ method: s, target: s, dailyUnits: n, eligibleHistoryDays: n,
      backtest: z.object({ method: s, evaluatedDays: n, maeUnits: n.nullable(), wape: n.nullable(),
        predictions: z.array(z.object({ date: s, actualUnits: n, predictedUnits: n })) }) }),
    assumptions: z.object({ unit: s, startDate: s, timeZone: s, horizonDays: n, demandKind: s, unmetDemand: s,
      reorderPoint: n, orderQuantity: n, leadTimeDays: n, ordering: s }),
    evidence: z.object({ snapshot: z.object({ throughSeconds: n, soldUnits: n, onHandUnits: n }),
      history: z.array(z.object({ sku: id, date: s, soldUnits: n, coverage: s, stockout: z.boolean() })),
      shipment: z.object({ units: n, etaDate: s }), sourceKind: s }) }),
]);
export const scenarioSchemas = { checkout: checkoutScenario, layout: layoutScenario, inventory: inventoryScenario };

const queueEvent = z.object({ arrivalSeconds: n, counterId: n.nullable(), startSeconds: n.nullable(),
  endSeconds: n.nullable(), status: z.enum(['COMPLETED', 'IN_SERVICE', 'WAITING']),
  waitSeconds: n.nullable(), waitLowerBoundSeconds: n });
const queueDetailRun = queueRun.extend({ events: z.array(queueEvent) });
const checkoutDetail = scoped.extend({ kind: z.literal('checkout'), provenance: z.literal('SYNTHETIC_QUEUE_EVENTS'),
  timeReference: z.literal('SCOPE_START'), baseline: queueDetailRun, alternative: queueDetailRun });
const layoutDetailRun = layoutRun.extend({ paths: z.array(z.array(xyz)),
  heatmap: z.object({ cellSize: n, cells: z.array(z.object({ x: n, y: n, personSeconds: n })) }) });
const layoutDetail = scoped.extend({ kind: z.literal('layout'), provenance: z.literal('SYNTHETIC_PAIRED_SPATIAL_MODEL'),
  unit: metre, baseline: layoutDetailRun, alternative: layoutDetailRun });
export const scenarioDetailSchemas = { checkout: checkoutDetail, layout: layoutDetail };

const unavailable = z.object({ status: z.literal('UNAVAILABLE') });
const available = z.object({ status: z.literal('AVAILABLE') });
const researchLabel = z.object({ label: s });
const scene = researchLabel.extend({ classification: z.literal('SYNTHETIC_RESEARCH') });
export const researchSchema = z.object({ mode: z.literal('RESEARCH'),
  citic: z.object({status:z.enum(['AVAILABLE','UNAVAILABLE']),label:s,classification:z.literal('REAL_NON_RETAIL_RESEARCH')}).optional(),
  site03: z.discriminatedUnion('status', [unavailable.merge(researchLabel),
    available.merge(researchLabel).extend({ dashboardUrl: z.literal('/research/'), replayUrl: z.literal('/replay/') })]),
  scene041: z.discriminatedUnion('status', [unavailable.merge(scene), available.merge(scene).extend({
    manifestSha256: s.regex(/^[a-f0-9]{64}$/u),
    metrics: z.object({ ap50: n, ap50_95: n, precision: n, recall: n, f1: n, tp: n, fp: n, fn: n,
      annotatedFrames: n, totalFrames: n }) })]),
});
export const pilotSchema = z.object({ mode: z.literal('RETAIL_PILOT'), status: z.literal('NOT_CONNECTED'),
  items: z.array(z.object({ id, label: s, requirement: s })) });

export const site03Schema = z.discriminatedUnion('status', [
  unavailable.extend({ schemaVersion: version }),
  available.extend({ schemaVersion: version, units: metre, bounds,
    scope: z.object({ classification: z.literal('REAL_RETAIL_RESEARCH'), siteId: z.literal('site03'), sceneId: id,
      sessionId: id, layoutStatus: z.literal('NO_SITE_CAD') }),
    timeline: z.object({ frames: z.array(z.object({ index: n, ticks: n })),
      timebase: z.object({ numerator: n, denominator: n }), syncStatus: z.literal('UNVERIFIED') }),
    cameras: z.array(z.object({ id, sensor: s, position: xyz, width: n, height: n,
      frames: z.array(z.object({ index: n, status: s, url: s.regex(/^\/replay\/frames\/[\w-]+\/frame-\d+\.jpg$/u),
        boxes: z.array(z.object({ trackId: id.nullable(), xyxy: bounds })) })) })),
    tracks: z.array(z.object({ id, cameraId: id, points: z.array(z.object({
      frame: n, position: xyz.nullable(), segment: id, state: s, uncertainty: s,
    })) })),
    heatmap: z.object({ cellSize: n, cameras: z.array(z.object({ id, cells: z.array(z.object({ x: n, y: n, seconds: n })) })) }),
    evidence: z.object({ acceptedLinks: n, ambiguousCandidates: n, scientificAccuracy: z.literal('NOT_EVALUATED') }),
  }),
]);

export type StoreScope = z.infer<typeof scope>;
export type StoreContext = z.infer<typeof contextSchema>;
export type StoreCommand = z.infer<typeof commandSchema>;
export type StoreGeometry = z.infer<typeof geometrySchema>;
export type StoreSpatial = z.infer<typeof spatialSchema>;
export type Checkout = z.infer<typeof checkoutSchema>;
export type CheckoutScenario = z.infer<typeof checkoutScenario>;
export type LayoutScenario = z.infer<typeof layoutScenario>;
export type InventoryScenario = z.infer<typeof inventoryScenario>;
export type Scenario = CheckoutScenario | LayoutScenario | InventoryScenario;
export type CheckoutDetail = z.infer<typeof checkoutDetail>;
export type LayoutDetail = z.infer<typeof layoutDetail>;
export type Research = z.infer<typeof researchSchema>;
export type Pilot = z.infer<typeof pilotSchema>;
export type Site03 = z.infer<typeof site03Schema>;
export type StoreFilters = { zoneId?: string | null; cameraId?: string | null; sku?: string | null; startSeconds?: number; endSeconds?: number };
export type ScenarioInput = ({ kind: 'checkout' } & CheckoutInput) |
  { kind: 'layout'; placement?: 'front' | 'rear' } |
  { kind: 'inventory'; sku?: string; delayDays?: number };
export type CheckoutInput = { counters?: number; serviceSeconds?: number };
export type ScenarioDetailInput = Exclude<ScenarioInput, { kind: 'inventory' }>;
