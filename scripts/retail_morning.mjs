// The dashboard has its own launch command. It never starts a training job.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const python = process.env.SMARTSTORE_PYTHON ?? path.join(cwd, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
if (!existsSync(python)) throw Error('Create .venv and install requirements/retail-intelligence.lock.txt first.');
const result = spawnSync(python, ['-B', '-u', '-m', 'scripts.retail_morning', ...process.argv.slice(2)], {
  cwd, stdio: 'inherit', env: { ...process.env, PYTHONUTF8: '1', OMP_NUM_THREADS: '3',
    OPENBLAS_NUM_THREADS: '1', MKL_NUM_THREADS: '1' },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
