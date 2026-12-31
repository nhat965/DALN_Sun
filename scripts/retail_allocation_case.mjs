import { parseArgs } from 'node:util';
import { createIntelligenceQuery, intelligenceBase } from '../packages/retail_dashboard/intelligence_api.mjs';
import { policies } from '../packages/retail_dashboard/allocation.mjs';

const { values: args } = parseArgs({ options: {
  case: { type: 'string', default: 'saved' }, policy: { type: 'string', default: 'P0' },
  compare: { type: 'string', default: 'P2' }, hour: { type: 'string' }, replay: { type: 'boolean' },
} });
if (!['saved', 'lost', 'near'].includes(args.case) || !policies.includes(args.policy) ||
    !policies.includes(args.compare) || args.policy === args.compare) {
  throw Error('Choose a case (saved, lost, near) and two different policies P0..P3.');
}
const port = process.env.SMARTSTORE_FRONTEND_PORT ?? '18779';
if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw Error('Invalid port');
const api = createIntelligenceQuery(process.env.SMARTSTORE_PUBLIC_RETAIL_ROOT ?? 'D:/SmartStore_Datasets/FreshRetailNet-50K');
function get(route, params) {
  const r = api.query(intelligenceBase + route + '.json', new URLSearchParams(params).toString());
  if (r.status !== 200) throw Error(r.body.code);
  return r.body;
}
try {
  const examples = get('allocation-findings', { view: 'review' }).examples;
  const example = examples.find(x => x.kind === args.case);
  if (!example) throw Error('No matching case in the verified period.');
  const { store, product, date } = example;
  const view = args.replay ? 'replay' : 'review';
  const { policy, compare } = args;
  const hour = args.hour ?? example.hour;
  const item = get('allocation', { store, product, date, hour, policy, compare, view });
  const locator = ['v2', store, product, date, hour, policy, compare, view, item.positionChecksum].join('.');
  console.log(JSON.stringify({
    url: 'http://127.0.0.1:' + port + '/app/?source=RESEARCH&allocation=' + locator + '#intelligence',
    scope: item.scope, queue: item.queue, atCursor: item.timeline[hour - 6],
    policies: item.allocations.map(a => ({ policy: a.policy, used: a.used, remaining: a.remaining,
      plan: a.plan, exhaustedAt: a.exhaustedAt, work: a.work.filter(w => w.product === product) })),
    review: item.review, positionChecksum: item.positionChecksum,
  }, null, 2));
} finally { api.close(); }
