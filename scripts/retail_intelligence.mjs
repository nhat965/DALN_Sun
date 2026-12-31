import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const [command, ...args] = process.argv.slice(2);
const python = path.join(cwd, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
if (!existsSync(python)) throw Error('Create .venv and install requirements/retail-intelligence.lock.txt first.');
const worker = spawnSync(python, ['-B', '-m', 'scripts.retail_intelligence', command, ...args], {
  cwd, stdio: 'inherit', env: { ...process.env, PYTHONUTF8: '1', OMP_NUM_THREADS: '3',
    OPENBLAS_NUM_THREADS: '1', MKL_NUM_THREADS: '1' },
});
if (worker.error) throw worker.error;
process.exitCode = worker.status ?? 1;
