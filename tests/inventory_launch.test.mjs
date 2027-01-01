import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { installLauncher, launch, opening, requireDashboard, shortcut } from '../scripts/inventory_launch.mjs';
import { planReplays, replayDigest } from '../scripts/replay_inventory_cases.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const built = existsSync(join(root, 'frontend/dist/index.html'));

test('the archived cases remain reproducible after adding inspection planning, follow-up and commercial review', () => {
  const report = name => JSON.parse(readFileSync(join(root, 'reports/tasks/inventory_digital_twin_v1', name + '.json')));
  const { cases } = report('test_evidence');
  const digest = rows => createHash('sha256').update(JSON.stringify(rows, null, 2)).digest('hex');
  assert.equal(digest(cases.runs), cases.sha256);
  // Walk the published chain from the end, pinning each prefix independently.
  // Later studies may append results, never replace a historical command.
  const extensions = [...cases.appended];
  const capacity = extensions.pop();
  assert.equal(capacity.tag,'weekly-capacity-v1');
  const beforeOptimization = cases.capacityProjection;
  const profile = report('performance_metrics').capacityBuild;
  assert.equal(beforeOptimization.oldProjection,profile.before.build.sha256);
  assert.equal(beforeOptimization.newProjection,report('weekly_capacity').projection);
  assert.equal(beforeOptimization.changes.length,capacity.added);
  assert.equal(profile.proof.frames,39);
  assert.equal(profile.profile.byDate.signature,profile.profile.bySku.signature);
  const priorRuns = cases.runs.slice(0,-capacity.added);
  for (const [i,change] of beforeOptimization.changes.entries()) {
    const current = cases.runs.at(i-capacity.added);
    assert.equal(change.previous.command,current.command);
    assert.notEqual(change.previous.sha256,current.sha256);
    assert.deepEqual(change.fields,['.plan.inputChecksum','.plan.outputChecksum','.plan.projection',
      ...(current.command.endsWith('--review') ? ['.review.inputChecksum','.review.outputChecksum','.review.pageChecksum'] : [])]);
    priorRuns.push(change.previous);
  }
  assert.equal(digest(priorRuns),beforeOptimization.previousDigest);
  assert.equal(beforeOptimization.previousDigest,'103d0969ee71c1c6a005ff01be1a1c4c54aeb1ea0c1a2d35716d7a3848da64fa');
  assert.deepEqual(cases.runs.slice(-capacity.added).map(r=>r.command),
    ['capacity','capacity --review','capacity-cost','capacity-cost --review'].map(k=>'node scripts/inventory.mjs simulate '+k));
  const afterWeekly = cases.runs.slice(0,-capacity.added);
  assert.equal(digest(afterWeekly),capacity.previousSha256);
  assert.equal(capacity.previousSha256,'9fd498d9cbf24bd44a90aad5f07dbc9b4572992660b2a8f38a80be9c7303c4d5');
  const weekly = extensions.pop();
  assert.equal(weekly.tag,'weekly-ledger-v1');
  assert.deepEqual(afterWeekly.slice(-weekly.added).map(r=>r.command),
    ['book','book --review','book-extra','book-extra --review'].map(k=>'node scripts/inventory.mjs simulate '+k));
  const afterDelivery = afterWeekly.slice(0,-weekly.added);
  assert.equal(digest(afterDelivery),weekly.previousSha256);
  assert.equal(weekly.previousSha256,'3ed5240d14cf8921713f2a9e46db078888ac419dda99f4fe89bcfdce76f1e78b');
  const delivery = extensions.pop();
  assert.equal(delivery.tag,'simulation-review-v1');
  assert.deepEqual(afterDelivery.slice(-delivery.added).map(r=>r.command),
    ['delivery','delivery --review','delivery-gap','delivery-gap --review'].map(k=>'node scripts/inventory.mjs simulate '+k));
  const afterPlan = afterDelivery.slice(0,-delivery.added);
  assert.equal(digest(afterPlan),delivery.previousSha256);
  assert.equal(delivery.previousSha256,'e21fb351154e996ca99265af3575590f6245a13db1bd7e29e8f792e9edd63b74');
  const plan = extensions.pop();
  assert.equal(plan.tag,'inspection-priority-v1');
  assert.deepEqual(afterPlan.slice(-plan.added).map(r => r.command), ['node scripts/inventory.mjs case priority']);
  const afterFollow = afterPlan.slice(0,-plan.added);
  assert.equal(digest(afterFollow),plan.previousSha256);
  assert.equal(plan.previousSha256,'bfe81aac40b71589ea1ea7a5a478f74e228ea80106a72586fd36c601cd026043');
  const follow = extensions.pop();
  assert.equal(follow.tag, 'inspection-review-v1');
  assert.deepEqual(afterFollow.slice(-follow.added).map(r => r.command),
    ['node scripts/inventory.mjs case followup', 'node scripts/inventory.mjs case followup --review']);
  const commercial = afterFollow.slice(0, -follow.added);
  assert.equal(digest(commercial), follow.previousSha256);
  assert.equal(follow.previousSha256, 'e3e8d3dc6e947b78d0e93ebecbd8835af28ef5605b1f2dbe39c62545394a3be4');
  const last = extensions.pop();
  assert.equal(last.tag, 'commercial-v1');
  assert.deepEqual(commercial.slice(-last.added).map(r => r.command),
    ['flows', 'flows-dates', 'flows-combined'].map(name => 'node scripts/inventory.mjs case ' + name + ' --review'));
  const prior = commercial.slice(0, -last.added);
  assert.equal(digest(prior), last.previousSha256);
  const before = report('performance_metrics').transferHTTP.extensions;
  const after = report('performance_metrics').comparison.extensions;
  for (const change of cases.projectionReplay.changes) {
    const { source, previous, matched } = change;
    assert.equal(change.prior, before[source]);
    assert.equal(change.current, after[source]);
    assert.equal(matched, previous.sha256);
    const ix = prior.findIndex(r => r.command === previous.command);
    assert.ok(ix >= 0);
    assert.notEqual(prior[ix].sha256, matched);
    prior[ix] = previous;
  }
  assert.equal(digest(prior), cases.projectionReplay.before);
});

test('published replay commands need explicit outcome access and only dispatch local read-only cases', () => {
  const { cases } = JSON.parse(readFileSync(join(root, 'reports/tasks/inventory_digital_twin_v1/test_evidence.json')));
  const ordinary = planReplays(cases, ['--all']);
  assert.ok(ordinary.length > 0 && ordinary.length < cases.commands);
  assert.ok(ordinary.every(run => !run.args.includes('--review')));
  assert.equal(planReplays(cases, ['--all', '--review']).length, cases.commands);
  assert.throws(() => planReplays(cases, ['--review']), /npm run/);
  assert.throws(() => planReplays(cases, ['unknown-case']), /npm run/);
  const gated = { commands: 1, runs: [{ ...cases.runs[0], command: 'node scripts/inventory.mjs case flows --review' }] };
  assert.throws(() => planReplays(gated, ['flows']), /npm run/);
  assert.deepEqual(planReplays(gated, ['flows', '--review'])[0].args, ['case', 'flows', '--review']);
  const bad = { ...cases.runs[0], command: 'node scripts/inventory.mjs prepare' };
  assert.throws(() => planReplays({ commands: 1, runs: [bad] }, ['--all']), /không hợp lệ/);
  const review = 'HẬU KIỂM · Có sử dụng kết quả sau thời điểm chọn.\n';
  const payload = '{\n  "value": null\n}\n';
  assert.equal(replayDigest(review + payload, true), replayDigest(payload.replaceAll('\n', '\r\n'), false));
  assert.throws(() => replayDigest(review + payload, false), /hậu kiểm/);
  assert.throws(() => replayDigest(payload, true), /hậu kiểm/);
});

test('first ready partition is a fallback only when no demo is pinned', () => {
  const sources = [{ dataset: 'set-d', available: true }, { dataset: 'set-c', available: true }];
  assert.equal(opening(sources), 'set-c');
  sources[1].available = false;
  assert.equal(opening(sources), 'set-d');
  assert.equal(opening(sources, 'pickup'), 'set-d');
  assert.equal(opening(sources, 'validation'), 'set-d');
  assert.throws(() => opening(sources, 'set-c'), /set-c/);
  sources[0].available = false;
  assert.throws(() => opening(sources), /chỉ mục/);
  assert.equal(opening(sources, 'exercise'), undefined);
});

test('an occupied port stays usable while a verified build launches on another loopback port',
  { skip: !built && 'needs frontend:build' }, async t => {
    requireDashboard(root);
    const env = { SMARTSTORE_FRONTEND_PORT: '0' };
    // Keep ordinary stdout separate from the Node 24 runner's serialized
    // test events, and check exactly when a user would see a notice.
    const notices = [];
    const recordNotice = message => notices.push(message);
    const prior = await launch(startModernFrontend, env, recordNotice);
    t.after(() => stopModernFrontendServer(prior.server));
    assert.deepEqual(notices, []);
    const local = await launch(startModernFrontend, { SMARTSTORE_FRONTEND_PORT: new URL(prior.url).port }, recordNotice);
    t.after(() => stopModernFrontendServer(local.server));
    assert.deepEqual(notices, ['Cổng đang dùng. Chuyển sang cổng cục bộ còn trống.']);
    assert.notEqual(new URL(local.url).port, new URL(prior.url).port);
    for (const app of [prior, local]) {
      assert.equal(new URL(app.url).hostname, '127.0.0.1');
      assert.equal(new URL(app.url).hash, '#inventory-twin');
      assert.match(await (await fetch(app.url)).text(), /id="root"/);
    }
    await assert.rejects(launch(startModernFrontend, { SMARTSTORE_FRONTEND_PORT: '-1' }, recordNotice), /Invalid/);
    assert.equal(notices.length, 1);
  });

test('doctor checks nested lazy imports by exact asset name and rejects an unrelated stale copy', t => {
  const dir = mkdtempSync(join(tmpdir(), 'inventory-build-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const save = (name, data = 'test') => {
    const path = join(dir, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, data);
  };
  const workspace = 'src/intelligence/inventory/InventoryTwin.tsx';
  save('node_modules/ajv/package.json');
  save('frontend/node_modules/react/package.json');
  save('frontend/dist/index.html', '<script src="/app/assets/index-1.js"></script>');
  save('frontend/dist/.vite/manifest.json', JSON.stringify({
    'index.html': { isEntry: true, file: 'assets/index-1.js', dynamicImports: [workspace] },
    [workspace]: { file: 'assets/InventoryTwin-1.js', dynamicImports: ['plans'] },
    plans: { file: 'assets/Replenishment-1.js', dynamicImports: ['cycle'] },
    cycle: { file: 'assets/DeliveryCycle-2.js' },
  }));
  for (const module of ['index', 'InventoryTwin', 'Replenishment', 'DeliveryCycle']) {
    save('frontend/dist/assets/' + module + '-1.js');
  }
  assert.throws(() => requireDashboard(dir), /frontend:build/);
  save('frontend/dist/assets/DeliveryCycle-2.js');
  requireDashboard(dir);
});

test('Windows installer pins a spaced path, respects explicit overrides and preserves files',
  { skip: process.platform !== 'win32' && 'Windows only' }, t => {
    const workspace = mkdtempSync(join(tmpdir(), 'Tồn kho & Demo! '));
    t.after(() => rmSync(workspace, { recursive: true }));
    const directory = join(workspace, 'demo');
    mkdirSync(join(workspace, 'scripts'));
    copyFileSync(join(root, 'scripts', shortcut), join(workspace, 'scripts', shortcut));
    writeFileSync(join(workspace, 'scripts/inventory.mjs'), 'console.log("stub-" + process.argv[2])');
    const path = installLauncher(workspace, directory);
    assert.equal(installLauncher(workspace, directory), path);
    const check = override => spawnSync('cmd.exe', ['/d', '/c', shortcut, '--check'], {
      cwd: directory, windowsHide: true, encoding: 'utf8', timeout: 10000,
      env: { ...process.env, SMARTSTORE_INVENTORY_WORKSPACE: override },
    });
    const ok = check('');
    assert.equal(ok.status, 0, ok.stderr + ok.stdout);
    assert.match(ok.stdout, /stub-doctor/);
    const missing = check(join(workspace, 'missing'));
    assert.equal(missing.status, 1);
    assert.doesNotMatch(missing.stdout, /stub-doctor/);
    writeFileSync(path, 'owner');
    assert.throws(() => installLauncher(workspace, directory), /Giữ nguyên/);
    assert.equal(readFileSync(path, 'utf8'), 'owner');
  });
