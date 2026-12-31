import { parseArgs } from 'node:util';
import { dates } from '../packages/contracts/retail_observation.mjs';
import { openPublishedAllocation } from '../packages/retail_dashboard/allocation_api.mjs';
import { allocationRoot, studyFolds } from '../packages/retail_dashboard/allocation_index.mjs';
import { interruptedDelivery, runAllocationCursor } from '../packages/retail_dashboard/allocation_cursor.mjs';
import { policies } from '../packages/retail_dashboard/allocation.mjs';

const { values: args } = parseArgs({ options: {
  store: { type: 'string', default: '0' }, date: { type: 'string', default: '2024-06-06' },
  policy: { type: 'string', default: 'P2' }, through: { type: 'string', default: '18' },
  session: { type: 'string', default: 'default' }, resume: { type: 'boolean' },
  continuous: { type: 'boolean' }, 'simulate-gap': { type: 'string' }, help: { type: 'boolean' },
} });
const usage = 'retail:allocation:stream -- --date YYYY-MM-DD --store 0 --policy P2 ' +
  '[--through 6..18] [--session name] [--resume | --continuous | --simulate-gap 6..17]';
if (args.help) { console.log(usage); process.exit(0); }
const day = dates.indexOf(args.date);
const fold = studyFolds.find(d => d <= day && day < d + 7);
const gap = args['simulate-gap'];
if (!fold || !policies.includes(args.policy) || !/^(0|[1-9]\d{0,2})$/.test(args.store) ||
    !/^([6-9]|1[0-8])$/.test(args.through) || !/^[a-z][a-z0-9-]{0,31}$/.test(args.session) ||
    (gap !== undefined && (!/^([6-9]|1[0-7])$/.test(gap) || args.through !== '18')) ||
    [args.resume, args.continuous, gap !== undefined].filter(Boolean).length > 1) throw Error(usage);
const root = allocationRoot();
const index = openPublishedAllocation(root, fold);
try {
  const scope = { store: Number(args.store), policy: args.policy, date: args.date };
  const result = gap !== undefined ? interruptedDelivery(index, scope, Number(gap)) :
    runAllocationCursor(index, scope, { through: Number(args.through), root: args.continuous ? null : root,
      session: args.session, resume: args.resume });
  console.log(JSON.stringify({ evidenceClass: 'PUBLIC_RESEARCH_DATA', queue: 'RESEARCH_ONLY', scope, ...result }));
} finally { index.close(); }
