import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cpu = process.env.SMARTSTORE_PYTHON ?? path.join(root, '.tools/python-embed/python.exe');
const gpu = process.env.SMARTSTORE_RA_GPU_PYTHON ?? 'D:/SmartStore_Envs/ra-gpu/Scripts/python.exe';
const [command, ...args] = process.argv.slice(2);
function run(executable, parameters) {
  const result = spawnSync(executable, parameters, {cwd: root, stdio: 'inherit', windowsHide: true,
    env: {...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8'}});
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
if (command === 'test') {
  const names = ['model', 'video', 'evaluation'].map(name => `tests/python/test_retailaction_learned_${name}.py`);
  names.push('tests/python/test_ra05_learned_runner_scope.py');
  run(cpu, ['-c', `import sys,pytest;sys.path.insert(0,${JSON.stringify(root)});sys.exit(pytest.main(${JSON.stringify(['-q', ...names])}))`]);
  run(process.execPath, ['--test', 'tests/retailaction_ra05_product.test.mjs']);
} else {
  const scripts = {train: 'train_ra05_learned.py', cache: 'build_ra05_video_cache.py',
    evaluate: 'evaluate_ra05_learned.py', replay: 'replay_ra05_learned_qa.py', matrix: 'run_ra05_matrix.py'};
  if (!(command in scripts)) throw new Error('Usage: test|train|cache|evaluate|replay|matrix [arguments]');
  const device = args.includes('--device') ? args[args.indexOf('--device') + 1] : 'cuda';
  const executable = ['train', 'replay'].includes(command) && device !== 'cpu' ? gpu : cpu;
  run(executable, ['-B', path.join(root, 'scripts', scripts[command]), ...args]);
}
