import { fileURLToPath } from 'node:url';
import { exportCITICSetup, parseSetupArguments, validateCITICSetup } from '../packages/spatial_foundation/setup.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
try {
  const { exportName } = parseSetupArguments(process.argv.slice(2));
  const draft = validateCITICSetup(root);
  const exportedPath = exportName ? exportCITICSetup(root, draft, exportName) : null;
  console.log(JSON.stringify({ ...draft, exportedPath }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
