import { reviewSummary } from './inventory_decision.mjs';

// One unfiltered ranking for the catalogue, work queue, explanation and tie-break study.
const levels = ['REVIEW', 'HIGH', 'MEDIUM', 'LOW'];
const priority = row => !row.review ? levels.length + 1 : row.review.due ? levels.indexOf(row.review.priority) : levels.length;
const compareText = (x, y) => x < y ? -1 : x > y ? 1 : 0;
const bySKU = (x, y) => compareText(x.productId, y.productId) || compareText(x.channelId, y.channelId);
const shortage = r => r.shortfallShare ?? -1;
function decorate(data) {
  const categories = new Set(), issues = new Set();
  const productIds = new Set();
  const counts = { recordedSales: 0, positiveSales: 0, availabilityOnly: 0, products: 0, observed: 0, missing: 0, zero: 0, risk: 0, assessable: 0, unassessed: 0, negative: 0, stale: 0, alerts: 0, work: 0, due: 0, monitoring: 0, urgent: 0 };
  for (const row of data.products) {
    categories.add(row.categoryId);
    row.issues.forEach(code => issues.add(code));
    row.review = reviewSummary(row);
    productIds.add(row.productId);
    counts.products++;
    if (row.sales !== null) counts.recordedSales++;
    if (row.sales > 0) counts.positiveSales++;
    if (row.sourceQuality === 'AVAILABILITY_ONLY') counts.availabilityOnly++;
    if (row.onHand !== null) counts.observed++;
    else counts.missing++;
    if (row.onHand === 0) counts.zero++;
    if (row.onHand < 0) counts.negative++;
    if (row.sourceQuality === 'STALE') counts.stale++;
    if (row.onHand > 0) counts[row.threshold === null ? 'unassessed' : 'assessable']++;
    if (['LOW_STOCK_CANDIDATE', 'OUT_OF_STOCK_CANDIDATE'].includes(row.inventoryStatus)) counts.risk++;
    if (row.review) {
      counts.alerts++;
      counts.work++;
      if (['REVIEW', 'HIGH'].includes(row.review.priority)) counts.urgent++;
      if (row.review.due) counts.due++;
      else counts.monitoring++;
    }
  }
  const sorted = data.products.sort((a, b) => priority(a) - priority(b) || shortage(b) - shortage(a) || bySKU(a, b));
  sorted.forEach((row, i) => { row.rank = row.review?.due ? i + 1 : null; });
  counts.uniqueProducts = productIds.size;
  return { products: sorted, trend: data.trend, counts, categories: [...categories].sort(), issues: [...issues].sort() };
}

const member = row => ({
  productId: row.productId, channelId: row.channelId, rank: row.rank,
  priority: row.review.priority, action: row.review.action, reason: row.review.reasonCode,
  shortfallShare: row.shortfallShare,
});

export { bySKU, decorate, member, priority, shortage };
