import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { installLauncher, launch, opening, requireDashboard, shortcut } from '../scripts/inventory_launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const built = existsSync(join(root, 'frontend/dist/index.html'));

test('first ready partition is a fallback only when no demo is pinned', () => {
  const sources = [{ dataset: 'set-d', available: true }, { dataset: 'set-c', available: true }];
  assert.equal(opening(sources), 'set-c');
  sources[1].available = false;
  assert.equal(opening(sources), 'set-d');
  assert.throws(() => opening(sources, 'set-c'), /set-c/);
  sources[0].available = false;
  assert.throws(() => opening(sources), /chỉ mục/);
  assert.equal(opening(sources, 'exercise'), 'exercise');
});

test('an occupied port stays usable while a verified build launches on another loopback port',
  { skip: !built && 'needs frontend:build' }, async t => {
    requireDashboard(root);
    const env = { SMARTSTORE_FRONTEND_PORT: '0' };
    const prior = await launch(startModernFrontend, env);
    t.after(() => stopModernFrontendServer(prior.server));
    const local = await launch(startModernFrontend, { SMARTSTORE_FRONTEND_PORT: new URL(prior.url).port });
    t.after(() => stopModernFrontendServer(local.server));
    assert.notEqual(new URL(local.url).port, new URL(prior.url).port);
    for (const app of [prior, local]) {
      assert.equal(new URL(app.url).hostname, '127.0.0.1');
      assert.equal(new URL(app.url).hash, '#inventory-twin');
      assert.match(await (await fetch(app.url)).text(), /id="root"/);
    }
    await assert.rejects(launch(startModernFrontend, { SMARTSTORE_FRONTEND_PORT: '-1' }), /Invalid/);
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
