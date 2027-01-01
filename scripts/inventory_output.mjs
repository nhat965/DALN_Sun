// Keep output accounting in the same Python guard as input acquisition and SQLite builds.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const python = join(cwd, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const job = name => ['-B', '-m', 'packages.dataset_manifest.inventory_output', name];
const failed = () => new Error('Kiểm tra .venv, tác vụ đang ghi và ngân sách lưu trữ của Inventory.');

export function writeStudy(name, report) {
  const result = spawnSync(python, job(name), { cwd, windowsHide: true,
    input: JSON.stringify(report, null, 2) + '\n', stdio: ['pipe', 'ignore', 'inherit'], timeout: 60_000 });
  if (result.status !== 0 || result.error) throw failed();
}

export async function captureLease(name) {
  const child = spawn(python, job(name), { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  const done = once(child, 'close');
  child.stdout.setEncoding('utf8');
  let message = '';
  for await (const data of child.stdout) {
    message += data;
    if (message.trim() === 'ready') break;
  }
  if (message.trim() !== 'ready') {
    child.stdin.end();
    await done;
    throw failed();
  }
  // Never keep a writer alive after an early failure of the Node driver.
  child.unref();
  child.stdin.unref();
  return async () => {
    child.ref();
    child.stdin.end();
    const [status] = await done;
    if (status !== 0) throw failed();
  };
}
