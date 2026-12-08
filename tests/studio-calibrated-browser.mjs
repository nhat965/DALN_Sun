import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const [dataRoot, output] = process.argv.slice(2);
const evidence = path.resolve(output);
await mkdir(evidence, { recursive: true });
process.env.SMARTSTORE_STUDIO_ROOT = path.join(evidence, 'local-state');
const app = await startModernFrontend({ args: [], env: { ...process.env, SMARTSTORE_DATA_ROOT: dataRoot, SMARTSTORE_FRONTEND_PORT: '0' } });
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.SMARTSTORE_REPLAY_PLAYWRIGHT ?? 'playwright');
let browser;
try {
  const inferencePath = path.join(evidence, 'inference-evidence.json');
  await promisify(execFile)(process.execPath, [path.resolve('tests/seed-studio-file-fixture.mjs'),
    app.url, dataRoot, inferencePath], { windowsHide: true });
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(app.url + '#twin-studio');
  await page.locator('.studio-launch-open select').selectOption('studio-file-fixture');
  await button('Mở cửa hàng').click();
  await page.getByRole('heading', { name: 'Camera fixture-camera', exact: true }).waitFor();
  await page.locator('.studio-camera').screenshot({ path: path.join(evidence, 'studio-calibration-overlay.png') });
  await page.getByLabel('Số khung đầu tệp').fill('60');
  await button('Chạy suy luận video').click();
  const stream = page.locator('[data-studio-stream=complete]');
  await stream.waitFor({ timeout: 45_000 });
  const results = JSON.parse(await readFile(inferencePath, 'utf8'));
  const timeline = results.events ?? results.timeline;
  const match = timeline?.find(row => row.type === 'frame' && row.boxes.some(box => box.floorPoint));
  await page.getByLabel('Khung đã xử lý').fill(String(match?.index ?? 7));
  await page.waitForFunction(() => Number(document.querySelector('[data-studio-stream]')?.dataset.projectedCount) > 0);
  const map = page.locator('[data-studio-view="2d"]');
  const marks = Number(await map.getAttribute('data-marks'));
  const heatCells = Number(await map.getAttribute('data-heat-cells'));
  assert.equal(marks, Number(await stream.getAttribute('data-projected-count')));
  assert.ok(marks > 0 && heatCells > 0);
  await page.locator('.studio-stream').screenshot({ path: path.join(evidence, 'studio-file-detection.png') });
  await page.locator('.studio-viewport').screenshot({ path: path.join(evidence, 'studio-projection-2d.png') });
  await button('3D').click();
  const scene = page.getByRole('img', { name: 'Mô hình Studio 3D theo hệ mét' });
  await scene.locator('canvas').waitFor();
  await page.waitForFunction(() => Number(document.querySelector('[data-heat-cell-count]')?.dataset.marks) > 0);
  assert.equal(Number(await scene.getAttribute('data-marks')), marks);
  assert.equal(Number(await scene.getAttribute('data-heat-cell-count')), heatCells);
  await page.locator('.studio-viewport').screenshot({ path: path.join(evidence, 'studio-projection-3d.png') });
  assert.deepEqual(errors, []);
  const summary = { browser: browser.version(), marks, heatCells, frame: Number(await stream.getAttribute('data-presented-frame')),
    pts: Number(await stream.getAttribute('data-presented-pts')), physicalValidation: 'NOT_EVALUATED', errors };
  await writeFile(path.join(evidence, 'studio-calibrated-browser.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(JSON.stringify(summary));
} finally {
  await browser?.close();
  await stopModernFrontendServer(app.server);
}
