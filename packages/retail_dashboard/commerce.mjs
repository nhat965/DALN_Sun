const DAY = 86400000;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const KEY = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/;

export class CommerceValidationError extends Error {
  constructor(detail) {
    super(`Invalid simulated commerce input: ${detail}`);
    this.name = 'CommerceValidationError';
    this.code = 'RETAIL_COMMERCE_INVALID';
  }
}

function check(condition, detail) {
  if (!condition) throw new CommerceValidationError(detail);
}

function shape(value, keys, detail) {
  check(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)), detail);
}

function isText(value) {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 160;
}

function isKey(value) {
  return typeof value === 'string' && KEY.test(value);
}

function number(value, detail, minimum = 0) {
  check(Number.isSafeInteger(value) && value >= minimum, detail);
  return value;
}

function datestring(value, detail) {
  check(typeof value === 'string' && UTC.test(value), detail);
  const ms = Date.parse(value);
  check(Number.isFinite(ms), detail);
  const iso = new Date(ms).toISOString();
  check(value === iso || value === iso.replace('.000Z', 'Z'), detail);
  return ms;
}

function index(items, label, parse) {
  check(Array.isArray(items), label);
  const map = new Map();
  for (const item of items) {
    const [key, value] = parse(item);
    check(!map.has(key), `${label} duplicate identifier`);
    map.set(key, value);
  }
  return map;
}

function readScope(scope, coverage) {
  shape(scope, ['id', 'storeId', 'mode', 'classification', 'currency', 'timeZone', 'start', 'end'], 'scope fields');
  check(isKey(scope.id) && isKey(scope.storeId) && scope.mode === 'SIMULATION' && scope.classification === 'SIMULATED_DATA'
    && scope.currency === 'VND' && scope.timeZone === 'UTC', 'unsupported scope');
  const start = datestring(scope.start, 'scope start');
  const end = datestring(scope.end, 'scope end');
  check(start % DAY === 0 && end % DAY === 0 && start < end && end - start <= 366 * DAY, 'UTC calendar window');
  const days = Array.from({ length: (end - start) / DAY }, (_, day) => new Date(start + day * DAY).toISOString().slice(0, 10));
  const covered = index(coverage, 'coverage', row => {
    shape(row, ['date', 'complete'], 'coverage fields');
    check(row.complete === true, 'incomplete coverage');
    return [row.date, true];
  });
  check(covered.size === days.length && days.every(day => covered.has(day)), 'missing or unexpected coverage day');
  return { start, end, days };
}

function readTimestamp(timestamp, window) {
  const ms = datestring(timestamp, 'event timestamp');
  check(ms >= window.start && ms < window.end, 'event outside scope');
  return ms;
}

function readReceipts(rows, products, window) {
  return index(rows, 'receipts', row => {
    const refund = row?.status === 'REFUND';
    const fields = ['id', 'timestamp', 'status', 'lines'];
    if (refund) fields.push('originalReceiptId');
    shape(row, fields, 'receipt fields');
    check(isKey(row.id) && ['SALE', 'REFUND', 'CANCELED'].includes(row.status), 'receipt kind or identifier');
    if (refund) check(isKey(row.originalReceiptId), 'refund original receipt identifier');
    const ms = readTimestamp(row.timestamp, window);
    const lines = index(row.lines, 'receipt lines', line => {
      shape(line, ['sku', 'quantity', 'unitPriceMinor', 'discountMinor'], 'receipt line fields');
      check(products.has(line.sku), 'receipt line SKU');
      const quantity = number(line.quantity, 'line quantity', 1);
      const gross = number(quantity * number(line.unitPriceMinor, 'unit price'), 'extended value');
      const discount = number(line.discountMinor, 'extended discount');
      check(discount <= gross, 'extended discount exceeds line value');
      return [line.sku, { sku: line.sku, quantity, gross, discount, net: gross - discount }];
    });
    check(lines.size > 0, 'empty receipt');
    return [row.id, { ...row, ms, lines }];
  });
}

function ordered(rows) {
  return [...rows].sort((a, b) => a.ms - b.ms || a.id.localeCompare(b.id, 'en'));
}

function add(target, field, delta) {
  const value = target[field] + delta;
  check(Number.isSafeInteger(value), 'aggregate integer overflow');
  target[field] = value;
}

function validateRefund(receipt, receipts, refunds) {
  const original = receipts.get(receipt.originalReceiptId);
  check(original?.status === 'SALE' && original.ms < receipt.ms, 'refund requires an earlier original sale');
  for (const [sku, line] of receipt.lines) {
    const originalLine = original.lines.get(sku);
    check(originalLine, 'refund SKU missing from original sale');
    const key = `${original.id}:${sku}`;
    const balance = refunds.get(key) ?? { units: 0, credit: 0 };
    add(balance, 'units', line.quantity);
    add(balance, 'credit', line.net);
    check(balance.units <= originalLine.quantity && balance.credit <= originalLine.net, 'refund exceeds original units or credit');
    refunds.set(key, balance);
  }
}

const rollup = () => ({ revenueMinor: 0, units: 0, refundedUnits: 0 });

function summarizeSales(receipts, catalog, days) {
  const zeroUnits = () => Object.fromEntries([...catalog.keys()].map(sku => [sku, 0]));
  const daily = new Map(days.map(date => [date, { date, revenueMinor: 0, transactions: 0, units: 0, soldUnits: 0,
    refundMinor: 0, unitsBySku: zeroUnits(), soldUnitsBySku: zeroUnits() }]));
  const products = new Map([...catalog.keys()].map(sku => [sku, { sku, ...rollup() }]));
  const groups = new Map([...new Set([...catalog.values()].map(row => row.group))].map(group => [group, { group, ...rollup() }]));
  const totals = { ...rollup(), grossMinor: 0, discountMinor: 0, salesMinor: 0, refundMinor: 0, transactions: 0 };
  const refunds = new Map();
  for (const receipt of ordered(receipts.values())) {
    if (receipt.status === 'CANCELED') continue;
    const day = daily.get(receipt.timestamp.slice(0, 10));
    const refund = receipt.status === 'REFUND';
    if (refund) validateRefund(receipt, receipts, refunds);
    else {
      add(day, 'transactions', 1);
      add(totals, 'transactions', 1);
    }
    for (const line of receipt.lines.values()) {
      const { sku, quantity, gross, discount, net } = line;
      const deltaUnits = refund ? -quantity : quantity;
      const deltaValue = refund ? -net : net;
      for (const target of [totals, products.get(sku), groups.get(catalog.get(sku).group)]) {
        add(target, 'units', deltaUnits);
        add(target, 'revenueMinor', deltaValue);
        if (refund) add(target, 'refundedUnits', quantity);
      }
      add(day, 'units', deltaUnits);
      add(day.unitsBySku, sku, deltaUnits);
      add(day, 'revenueMinor', deltaValue);
      if (refund) {
        add(day, 'refundMinor', net);
        add(totals, 'refundMinor', net);
      } else {
        add(day, 'soldUnits', quantity);
        add(day.soldUnitsBySku, sku, quantity);
        add(totals, 'grossMinor', gross);
        add(totals, 'discountMinor', discount);
        add(totals, 'salesMinor', net);
      }
    }
  }
  totals.averageTransactionValueMinor = totals.transactions ? Math.round(totals.revenueMinor / totals.transactions) : null;
  totals.unitsPerTransaction = totals.transactions ? totals.units / totals.transactions : null;
  return { totals, daily: [...daily.values()], groups: [...groups.values()], products: [...products.values()] };
}

function summarizeInventory(inventory, receipts, catalog, window) {
  shape(inventory, ['opening', 'events'], 'inventory fields');
  const state = index(inventory.opening, 'opening inventory', row => {
    shape(row, ['sku', 'onHand', 'threshold'], 'opening inventory fields');
    check(catalog.has(row.sku), 'opening inventory SKU');
    return [row.sku, { sku: row.sku, name: catalog.get(row.sku).name,
      onHand: number(row.onHand, 'opening on-hand'), threshold: number(row.threshold, 'threshold'), incoming: 0 }];
  });
  check(state.size === catalog.size, 'missing opening SKU');
  const events = index(inventory.events, 'inventory events', row => {
    const fields = ['id', 'timestamp', 'sku', 'kind', 'quantity'];
    if (row?.kind === 'RECEIVE') fields.push('incomingId');
    shape(row, fields, 'inventory event fields');
    check(isKey(row.id) && !receipts.has(row.id) && catalog.has(row.sku)
      && ['RESTOCK', 'INCOMING', 'RECEIVE', 'ADJUSTMENT'].includes(row.kind), 'inventory event kind, identifier or SKU');
    if (row.kind === 'RECEIVE') check(isKey(row.incomingId), 'receive incoming identifier');
    if (row.kind === 'ADJUSTMENT') check(Number.isSafeInteger(row.quantity) && row.quantity !== 0, 'signed adjustment quantity');
    else number(row.quantity, 'inventory event quantity', 1);
    return [row.id, { ...row, ms: readTimestamp(row.timestamp, window) }];
  });
  const actions = [...events.values()];
  for (const receipt of receipts.values()) {
    if (receipt.status !== 'SALE') continue;
    for (const { sku, quantity } of receipt.lines.values()) {
      actions.push({ id: receipt.id, timestamp: receipt.timestamp, ms: receipt.ms, sku, quantity, kind: 'SALE' });
    }
  }
  const pending = new Map();
  const history = ordered(actions).map(row => {
    const item = state.get(row.sku);
    let delta = row.kind === 'SALE' ? -row.quantity : row.quantity;
    if (row.kind === 'INCOMING') {
      delta = 0;
      add(item, 'incoming', row.quantity);
      pending.set(row.id, { sku: row.sku, ms: row.ms, remaining: row.quantity });
    } else if (row.kind === 'RECEIVE') {
      const order = pending.get(row.incomingId);
      check(order?.sku === row.sku && order.ms < row.ms && order.remaining >= row.quantity,
        'receive requires enough remaining quantity on an earlier incoming order for the same SKU');
      order.remaining -= row.quantity;
      add(item, 'incoming', -row.quantity);
    }
    add(item, 'onHand', delta);
    check(item.onHand >= 0, 'negative stock');
    return { timestamp: row.timestamp, sku: row.sku, kind: row.kind, quantity: row.quantity,
      delta, onHand: item.onHand, incoming: item.incoming, eventId: row.id };
  });
  const items = [...catalog.keys()].map(sku => {
    const item = state.get(sku);
    const { onHand, threshold, incoming } = item;
    return { ...item, suggested: Math.max(0, Math.max(0, threshold - onHand) - incoming),
      status: onHand === 0 ? 'STOCKOUT' : onHand <= threshold ? 'LOW_STOCK' : 'IN_STOCK' };
  });
  return { items, history };
}

export function buildCommerce(input) {
  shape(input, ['schemaVersion', 'scope', 'coverage', 'catalog', 'receipts', 'inventory'], 'document fields');
  check(input.schemaVersion === 1, 'unsupported schema version');
  const window = readScope(input.scope, input.coverage);
  const catalog = index(input.catalog, 'catalog', row => {
    shape(row, ['sku', 'name', 'group'], 'catalog fields');
    check(isKey(row.sku) && isText(row.name) && isText(row.group), 'catalog values');
    return [row.sku, { ...row }];
  });
  check(catalog.size > 0, 'empty catalog');
  const receipts = readReceipts(input.receipts, catalog, window);
  return {
    schemaVersion: 1,
    scope: { ...input.scope },
    provenance: { classification: 'SIMULATED_DATA', fixtureId: input.scope.id },
    catalog: [...catalog.values()],
    sales: summarizeSales(receipts, catalog, window.days),
    inventory: summarizeInventory(input.inventory, receipts, catalog, window),
  };
}
