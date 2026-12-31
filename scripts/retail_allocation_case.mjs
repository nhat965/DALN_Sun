import { parseArgs } from 'node:util';
import { createIntelligenceQuery, intelligenceBase } from '../packages/retail_dashboard/intelligence_api.mjs';
import { policies } from '../packages/retail_dashboard/allocation.mjs';

const usage = [
  'retail:allocation:case -- --store ID --product SKU --date YYYY-MM-DD --hour 6..21 [--review]',
  'retail:allocation:case -- --case saved|lost|near [--replay] [--hour 6..21]',
  'Optional: --policy P0 --compare P2. Named examples were selected in a P0/P2 postmortem.',
].join('\n');

// Explicit positions never use the postmortem to locate a product. Case
// examples retain their retrospective selection provenance in both views.
export function readCase(api, argv, port = '18779') {
  const { values: args } = parseArgs({ args: argv, options: {
    store: { type: 'string' }, product: { type: 'string' }, date: { type: 'string' },
    case: { type: 'string' }, policy: { type: 'string', default: 'P0' },
    compare: { type: 'string', default: 'P2' }, hour: { type: 'string' },
    replay: { type: 'boolean' }, review: { type: 'boolean' },
  } });
  const { policy, compare } = args;
  const explicit = [args.store, args.product, args.date].some(v => v !== undefined);
  const kind = args.case ?? 'saved';
  if (!['saved', 'lost', 'near'].includes(kind) || !policies.includes(policy) ||
      !policies.includes(compare) || policy === compare || args.replay && args.review ||
      explicit && (args.case !== undefined || !args.store || !args.product || !args.date || !args.hour)) {
    throw Error(usage);
  }
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw Error('Invalid port');
  function get(route, params) {
    const r = api.query(intelligenceBase + route + '.json', new URLSearchParams(params).toString());
    if (r.status !== 200) throw Error(r.body.code);
    return r.body;
  }
  const position = explicit ? args : get('allocation-findings', { view: 'review' }).examples.find(x => x.kind === kind);
  if (!position) throw Error('No matching case in the verified period.');
  const view = args.replay || explicit && !args.review ? 'replay' : 'review';
  const item = get('allocation', { store: position.store, product: position.product, date: position.date,
    hour: args.hour ?? position.hour, policy, compare, view });
  const { store, product, date, hour } = item.scope;
  const locator = ['v2', store, product, date, hour, policy, compare, view, item.positionChecksum].join('.');
  return {
    selection: explicit ? { source: 'EXPLICIT_POSITION' } :
      { source: 'RETROSPECTIVE_EXAMPLE', comparison: 'P2-P0', kind, originHour: position.hour },
    url: 'http://127.0.0.1:' + port + '/app/?source=RESEARCH&allocation=' + locator + '#intelligence',
    scope: item.scope, queue: item.queue, atCursor: item.timeline[hour - 6],
    policies: item.allocations.map(a => ({ policy: a.policy, used: a.used, remaining: a.remaining,
      plan: a.plan, exhaustedAt: a.exhaustedAt, work: a.work.filter(w => w.product === product) })),
    review: item.review, positionChecksum: item.positionChecksum,
  };
}

if (import.meta.main) {
  if (process.argv.includes('--help')) console.log(usage);
  else {
    const api = createIntelligenceQuery(process.env.SMARTSTORE_PUBLIC_RETAIL_ROOT ?? 'D:/SmartStore_Datasets/FreshRetailNet-50K');
    try {
      console.log(JSON.stringify(readCase(api, process.argv.slice(2), process.env.SMARTSTORE_FRONTEND_PORT), null, 2));
    } finally { api.close(); }
  }
}
