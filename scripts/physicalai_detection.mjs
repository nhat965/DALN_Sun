import {
  evaluate, executionEvidence, produce, requireThat, sealBundle, validateBundle,
} from '../packages/physicalai_detection/index.mjs';

const COMMAND_OPTIONS = new Map([
  ['evidence', []],
  ['produce', ['output', 'selection', 'authorization']],
  ['validate', ['bundle', 'temp', 'authorization']],
  ['seal', ['bundle', 'temp', 'authorization']],
  ['evaluate', ['bundle', 'gt', 'availability', 'output', 'temp', 'authorization']],
]);

const [command, ...args] = process.argv.slice(2);
try {
  const allowed = COMMAND_OPTIONS.get(command);
  requireThat(allowed, 'COMMAND_OR_OPTION');
  requireThat(args.length % 2 === 0, 'KEY_VALUE_ARGUMENTS');
  const options = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i].slice(2);
    requireThat(args[i].startsWith('--') && allowed.includes(name), 'COMMAND_OR_OPTION');
    requireThat(!options.has(name), 'DUPLICATE_ARGUMENT');
    options.set(name, args[i + 1]);
  }
  const authorization = options.get('authorization') ?? null;
  const bundleDirectory = options.get('bundle');
  const tempDirectory = options.get('temp');
  let result;
  switch (command) {
    case 'evidence':
      result = executionEvidence();
      break;
    case 'produce':
      result = await produce({
        outputDirectory:options.get('output'), selectionKind:options.get('selection'), authorization,
      });
      break;
    case 'validate':
      result = await validateBundle(bundleDirectory, {tempDirectory, authorization});
      break;
    case 'seal':
      result = await sealBundle(bundleDirectory, {tempDirectory, authorization});
      break;
    case 'evaluate':
      result = await evaluate({
        bundleDirectory, tempDirectory, authorization, gtPath:options.get('gt'),
        availabilityPath:options.get('availability') ?? null, outputDirectory:options.get('output'),
      });
      break;
  }
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
