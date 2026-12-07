import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cpu = process.env.SMARTSTORE_PYTHON ?? path.join(root, '.tools/python-embed/python.exe');
const [command, ...args] = process.argv.slice(2);
const scripts = {
  audit: 'audit_ra06_learning.py',
  annotations: 'review_ra06_annotations.py',
  cache: 'build_ra06_oracle_cache.py',
  d1: 'run_ra06_oracle_classifier.py',
  d2: 'run_ra06_presence_diagnostic.py',
  spatial: 'run_ra06_spatial_diagnostics.py',
  replay: 'replay_ra06_diagnostics_qa.py',
};
let parameters;
if (command === 'test') {
  const files = ['learning_audit', 'oracle_classifier', 'presence_diagnostic', 'spatial_diagnostics']
    .map(name => `tests/python/test_ra06_${name}.py`);
  parameters = ['-B', '-c', `import sys,pytest;sys.path.insert(0,${JSON.stringify(root)});sys.exit(pytest.main(${JSON.stringify(['-q', ...files])}))`];
} else if (command in scripts) {
  parameters = ['-B', path.join(root, 'scripts', scripts[command]), ...args];
} else {
  throw new Error('Usage: test|audit|annotations|cache|d1|d2|spatial|replay [arguments]. GPU qualification uses its explicit documented interpreter.');
}
const result = spawnSync(cpu, parameters, {
  cwd: root, stdio: 'inherit', windowsHide: true,
  env: {...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8'},
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
