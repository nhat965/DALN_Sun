import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { exportCITICSetup, parseSetupArguments, validateCITICSetup } from '../packages/spatial_foundation/setup.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const config = 'configs/sources/citic-capture3-1.0.0.json';

function scratch(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'smartstore-setup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('setup CLI accepts a new local draft label and rejects path and source overrides', () => {
  assert.deepEqual(parseSetupArguments([]), {});
  assert.deepEqual(parseSetupArguments(['--export-draft', 'capture3-a']), { exportName: 'capture3-a' });
  for (const args of [['--root', 'D:/other'], ['--export-draft', '../../existing'], ['--export-draft', 'C:/test'],
    ['--export-draft', 'name' + String.fromCharCode(92) + 'other'], ['--export-draft', undefined],
    ['--export-draft'], ['--export-draft', 'a', 'b']]) {
    assert.throws(() => parseSetupArguments(args), /Usage/);
  }
});

test('setup rejects modified configuration before resolving any content paths', t => {
  const root = scratch(t);
  mkdirSync(path.join(root, 'configs', 'sources'), { recursive: true });
  cpSync(path.join(repo, config), path.join(root, config));
  const content = JSON.parse(readFileSync(path.join(root, config)));
  content.assets[0].path = '../../policy';
  writeFileSync(path.join(root, config), JSON.stringify(content));
  assert.throws(() => validateCITICSetup(root), /SOURCE_HASH/);
});

test('setup fails closed when exact raw assets are missing', t => {
  assert.throws(() => validateCITICSetup(repo, scratch(t)), /ENOENT/);
});

test('draft publication uses fixed ignored directory and rejects overwrite', t => {
  const root = scratch(t);
  const draft = { status: 'DRAFT_VALIDATED_RESEARCH_ONLY' };
  const file = exportCITICSetup(root, draft, 'one');
  assert.equal(file, 'reports/generated/citic-spatial-setup/one.json');
  assert.throws(() => exportCITICSetup(root, { status: 'replacement' }, 'one'), /EEXIST/);
  assert.deepEqual(JSON.parse(readFileSync(path.join(root, file))), draft);
});

test('draft publication rejects an output directory junction', t => {
  const root = scratch(t);
  const outside = scratch(t);
  mkdirSync(path.join(root, 'reports'), { recursive: true });
  symlinkSync(outside, path.join(root, 'reports', 'generated'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => exportCITICSetup(root, {}, 'one'), /OUTPUT_PATH_UNAUTHORIZED/);
});
