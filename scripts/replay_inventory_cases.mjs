// Re-read published cases from the local research indexes. Never execute a command line from a report.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const evidence = new URL('../reports/tasks/inventory_digital_twin_v1/test_evidence.json', import.meta.url);
const reviewHeader = 'HẬU KIỂM · Có sử dụng kết quả sau thời điểm chọn.\n';
const usage = 'npm run retail:inventory:replay -- [negative missing risk simulate | --all] [--review]';

export function planReplays(cases, flags) {
  const all = flags.includes('--all');
  const review = flags.includes('--review');
  const names = flags.filter(v => !['--all', '--review'].includes(v));
  if (new Set(flags).size !== flags.length || (all && names.length) || (review && !all && !names.length)) throw Error(usage);
  const recorded = new Set();
  if (!Array.isArray(cases.runs) || cases.runs.length !== cases.commands || !cases.commands) throw Error('Thiếu bằng chứng phát lại.');
  const runs = cases.runs.map(({ command, sha256, exit }) => {
    const match = /^node scripts\/inventory\.mjs (case|simulate) ([a-z][a-z0-9-]*|--compare-leads)( --review)?$/.exec(command);
    if (!match || match[0] !== command || exit !== 0 || !/^[0-9a-f]{64}$/.test(sha256) ||
        (match[2] === '--compare-leads' && (match[1] !== 'simulate' || match[3])) || recorded.has(command)) {
      throw Error('Bằng chứng lệnh không hợp lệ.');
    }
    recorded.add(command);
    const args = [match[1], match[2]];
    if (match[3]) args.push('--review');
    return { name: match[2] === '--compare-leads' ? 'simulate' : match[2], args, review: Boolean(match[3]), sha256 };
  });
  const requested = names.length ? names : ['negative', 'missing', 'risk', 'simulate'];
  if (!all && requested.some(name => !runs.some(r => r.name === name && (review || !r.review)))) throw Error(usage);
  const chosen = runs.filter(r => (all || requested.includes(r.name)) && (!r.review || review));
  if (review && !chosen.some(r => r.review)) throw Error('Nhóm đã chọn chưa có hậu kiểm được lưu.');
  return chosen;
}

export function replayDigest(stdout, review) {
  const normalized = stdout.replaceAll('\r\n', '\n');
  if (review !== normalized.startsWith(reviewHeader)) throw Error('Sai chế độ hậu kiểm.');
  const payload = review ? normalized.slice(reviewHeader.length) : normalized;
  if (!['{\n', '[\n'].includes(payload.slice(0, 2)) || !payload.endsWith('\n')) throw Error('Thiếu nội dung kết quả.');
  return createHash('sha256').update(payload).digest('hex');
}

function main() {
  const runs = planReplays(JSON.parse(readFileSync(evidence, 'utf8')).cases, process.argv.slice(2));
  if (runs.some(r => r.review)) console.log('HẬU KIỂM · Nhóm này có lệnh dùng kết quả sau thời điểm chọn.');
  let matched = 0;
  for (const { args, review, sha256 } of runs) {
    const run = spawnSync(process.execPath, ['scripts/inventory.mjs', ...args], {
      cwd: root, encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
    });
    const label = args.join(' ');
    if (run.status !== 0 || run.error) {
      console.error('Không chạy được · ' + label + ' · Kiểm tra nguồn và chỉ mục bằng retail:inventory:doctor.');
      continue;
    }
    try {
      const actual = replayDigest(run.stdout, review);
      if (actual !== sha256) console.error('Khác kết quả đã lưu · ' + label + ' · SHA-256 ' + actual);
      else { matched++; console.log('Khớp · ' + label); }
    } catch (e) { console.error(label + ' · ' + e.message); }
  }
  console.log('Khớp đầu ra ' + matched + '/' + runs.length + ' lệnh đã chọn. Không xác nhận độ chính xác của nguồn.');
  if (matched !== runs.length) process.exitCode = 1;
}

if (process.argv[1] && process.argv[1] !== '-' && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try { main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
